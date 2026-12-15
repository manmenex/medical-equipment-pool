"""Roadmap PR25B -- read-only export API (outbox, counter, machine keys).

Three tables, all new and additive:

* ``export_events`` -- an outbox: one row per dispatch or receipt, keyed by a
  gap-free, commit-ordered ``seq``. The export API pages over this table by
  ``seq`` and never by a timestamp (see ``app.services.export_service`` for
  why that is safe under concurrent writers).
* ``export_event_counter`` -- a single row holding the last assigned ``seq``.
  Taking its row lock is what makes ``seq`` follow commit order.
* ``export_api_keys`` -- credentials for the external machine consumer
  (Nsmart Realtime). Only a SHA-256 digest of the key is stored.

This system never calls the consumer; the consumer polls.
"""
import uuid
from datetime import datetime

from sqlalchemy import BigInteger, Boolean, Integer, CheckConstraint, ForeignKey, Index, String, UniqueConstraint, Uuid, func, text
from sqlalchemy.orm import Mapped, mapped_column

from app.db.base import Base
from app.models.mixins import UTCDateTime, UUIDPKMixin

EVENT_TYPE_DISPATCH = "dispatch"
EVENT_TYPE_RECEIPT = "receipt"
# D29: HN added later to an open dispatch (D15). Visible only to `hn`-scoped
# keys on the dedicated HN listener; other keys skip it.
EVENT_TYPE_HN_UPDATE = "hn_update"
ALL_EVENT_TYPES = (EVENT_TYPE_DISPATCH, EVENT_TYPE_RECEIPT, EVENT_TYPE_HN_UPDATE)


class ExportEvent(Base):
    __tablename__ = "export_events"
    __table_args__ = (
        UniqueConstraint("event_id", name="uq_export_events_event_id"),
        # D28: a transaction may now be received again after a receipt void, so
        # (transaction_id, event_type) is no longer unique. Idempotency key
        # instead: at most one compensating event per original event.
        Index(
            "uq_export_events_corrects_event_id",
            "corrects_event_id",
            unique=True,
            postgresql_where=text("corrects_event_id IS NOT NULL"),
            sqlite_where=text("corrects_event_id IS NOT NULL"),
        ),
        CheckConstraint("event_type IN ('dispatch', 'receipt', 'hn_update')", name="ck_export_events_event_type"),
        Index(
            "uq_export_events_tx_type_generation",
            "transaction_id",
            "event_type",
            "generation",
            unique=True,
            postgresql_where=text("correction = false AND withdrawn = false AND event_type IN ('dispatch', 'receipt')"),
            sqlite_where=text("correction = 0 AND withdrawn = 0 AND event_type IN ('dispatch', 'receipt')"),
        ),
        Index("ix_export_events_event_at", "event_at"),
    )

    # Assigned explicitly from export_event_counter -- deliberately NOT a
    # SERIAL/IDENTITY column: a sequence hands out numbers in *call* order,
    # not commit order, which is exactly the bug this table exists to avoid.
    seq: Mapped[int] = mapped_column(BigInteger, primary_key=True, autoincrement=False)
    event_id: Mapped[uuid.UUID] = mapped_column(Uuid, nullable=False, default=uuid.uuid4)
    event_type: Mapped[str] = mapped_column(String(20), nullable=False)
    transaction_id: Mapped[uuid.UUID] = mapped_column(
        ForeignKey("borrow_transactions.id", ondelete="RESTRICT"), nullable=False
    )
    event_at: Mapped[datetime] = mapped_column(UTCDateTime, nullable=False)
    created_at: Mapped[datetime] = mapped_column(UTCDateTime, server_default=func.now(), nullable=False)
    # D28: n-th emission of this (transaction, type): number of earlier events of
    # that type that were voided (withdrawn or corrected). Together with the
    # partial unique index below it makes a retried normal emit a no-op error.
    generation: Mapped[int] = mapped_column(Integer, nullable=False, default=0, server_default=text("0"))
    # D28: compensating event for a void done after the original was visible.
    correction: Mapped[bool] = mapped_column(Boolean, nullable=False, default=False, server_default=text("false"))
    # event_id (not seq) of the original event this one compensates.
    corrects_event_id: Mapped[uuid.UUID | None] = mapped_column(Uuid, nullable=True)
    # D28: original voided while still inside its hold-back window; never exposed.
    withdrawn: Mapped[bool] = mapped_column(Boolean, nullable=False, default=False, server_default=text("false"))


class ExportEventCounter(Base):
    __tablename__ = "export_event_counter"
    __table_args__ = (CheckConstraint("id = 1", name="ck_export_event_counter_singleton"),)

    id: Mapped[int] = mapped_column(primary_key=True, autoincrement=False)
    last_seq: Mapped[int] = mapped_column(BigInteger, nullable=False, default=0, server_default=text("0"))


class ExportApiKey(UUIDPKMixin, Base):
    __tablename__ = "export_api_keys"
    __table_args__ = (UniqueConstraint("key_hash", name="uq_export_api_keys_key_hash"),)

    name: Mapped[str] = mapped_column(String(100), nullable=False)
    # SHA-256 hex of the full key. The key is 256 bits of CSPRNG output, so a
    # fast hash is the right tool (no dictionary to slow down); bcrypt would
    # only add latency to every poll.
    key_hash: Mapped[str] = mapped_column(String(64), nullable=False)
    # First characters of the key, shown in listings so an administrator can
    # tell keys apart. Not sufficient to authenticate.
    key_prefix: Mapped[str] = mapped_column(String(16), nullable=False)
    created_at: Mapped[datetime] = mapped_column(UTCDateTime, server_default=func.now(), nullable=False)
    created_by_user_id: Mapped[uuid.UUID | None] = mapped_column(ForeignKey("users.id", ondelete="RESTRICT"))
    revoked_at: Mapped[datetime | None] = mapped_column(UTCDateTime, nullable=True)
    revoked_by_user_id: Mapped[uuid.UUID | None] = mapped_column(ForeignKey("users.id", ondelete="RESTRICT"))
    last_used_at: Mapped[datetime | None] = mapped_column(UTCDateTime, nullable=True)
    # D29: only an administrator may create/revoke an hn-scoped key. HN is
    # returned only to such a key AND only on the dedicated HN listener.
    scope_hn: Mapped[bool] = mapped_column(Boolean, nullable=False, default=False, server_default=text("false"))
    # D34: may POST keying status for export events (never reads HN).
    scope_keying_report: Mapped[bool] = mapped_column(
        Boolean, nullable=False, default=False, server_default=text("false")
    )
    # D52/D55: the N Smart connector worker may upsert the hospital-wide
    # register and PM/CAL lines. Like every export key it can also read the
    # non-HN event stream; HN still needs scope_hn and the D29 listener.
    scope_nsmart_sync: Mapped[bool] = mapped_column(
        Boolean, nullable=False, default=False, server_default=text("false")
    )


class NsmartTypeCount(Base):
    """D35: latest per-equipment-type loan counts read by the external tool from N
    Smart's loan page. One row per type; each report replaces the whole snapshot.
    Informational only (Standby summary); holds no patient data."""

    __tablename__ = "nsmart_type_counts"

    equipment_type: Mapped[str] = mapped_column(String(100), primary_key=True)
    total: Mapped[int] = mapped_column(Integer, nullable=False)
    available: Mapped[int] = mapped_column(Integer, nullable=False)
    lent: Mapped[int] = mapped_column(Integer, nullable=False)
    reported_at: Mapped[datetime] = mapped_column(UTCDateTime, nullable=False)
    reported_by_key_id: Mapped[uuid.UUID | None] = mapped_column(
        ForeignKey("export_api_keys.id", ondelete="RESTRICT"), nullable=True
    )


KEYING_STATUSES = ("keyed", "failed", "manual", "skipped")


class KeyedStatus(Base):
    """D34: latest keying status reported by the external keying tool for one
    export event. Informational only; never read by any lifecycle, report or
    export path. Holds no HN or patient data."""

    __tablename__ = "keyed_status"
    __table_args__ = (
        CheckConstraint("status IN ('keyed', 'failed', 'manual', 'skipped')", name="ck_keyed_status_status"),
    )

    event_id: Mapped[uuid.UUID] = mapped_column(
        Uuid, ForeignKey("export_events.event_id", ondelete="RESTRICT"), primary_key=True
    )
    status: Mapped[str] = mapped_column(String(10), nullable=False)
    nsmart_ref: Mapped[str | None] = mapped_column(String(64), nullable=True)
    keyed_at: Mapped[datetime] = mapped_column(UTCDateTime, nullable=False)
    message: Mapped[str | None] = mapped_column(String(200), nullable=True)
    reported_by_key_id: Mapped[uuid.UUID | None] = mapped_column(
        ForeignKey("export_api_keys.id", ondelete="RESTRICT"), nullable=True
    )
    updated_at: Mapped[datetime] = mapped_column(UTCDateTime, server_default=func.now(), nullable=False)


MISMATCH_KINDS = ("nsmart_lent_mep_returned", "mep_out_nsmart_not_lent", "ward_differs")


class NsmartMismatchSnapshot(Base):
    """D42: header of the latest N Smart vs MEP mismatch snapshot reported by the
    external tool. A single row (``id`` = 1) so an empty snapshot ("no mismatches
    as of <time>") is still known. Display only; holds no patient data."""

    __tablename__ = "nsmart_mismatch_snapshot"

    id: Mapped[int] = mapped_column(Integer, primary_key=True, default=1)
    snapshot_at: Mapped[datetime] = mapped_column(UTCDateTime, nullable=False)
    received_at: Mapped[datetime] = mapped_column(UTCDateTime, server_default=func.now(), nullable=False)
    item_count: Mapped[int] = mapped_column(Integer, nullable=False)


class NsmartMismatch(UUIDPKMixin, Base):
    """D42: one reported mismatch. Each report replaces all rows. ``bcm_code`` is kept
    as reported (resolved to equipment at read time, unknown codes are kept). No FK on
    purpose: a snapshot is display data and must never block equipment changes."""

    __tablename__ = "nsmart_mismatches"
    __table_args__ = (
        CheckConstraint(
            "kind IN ('nsmart_lent_mep_returned', 'mep_out_nsmart_not_lent', 'ward_differs')",
            name="ck_nsmart_mismatches_kind",
        ),
    )

    bcm_code: Mapped[str] = mapped_column(String(100), nullable=False, index=True)
    kind: Mapped[str] = mapped_column(String(30), nullable=False)
    nsmart_dept: Mapped[str | None] = mapped_column(String(100), nullable=True)
    nsmart_order: Mapped[str | None] = mapped_column(String(64), nullable=True)
    nsmart_borrowed_at: Mapped[str | None] = mapped_column(String(64), nullable=True)


NSMART_LOAN_STATES = ("borrowed", "returned")


class NsmartLoanStatus(UUIDPKMixin, Base):
    """D61: latest N Smart loan state of one Pool device, reported by the external
    keying tool. One row per equipment (upsert by ``equipment_id``). Display only:
    never read by a lifecycle/report/export path and never changes equipment state.
    No FK on purpose (display data must never block equipment changes). No patient data."""

    __tablename__ = "nsmart_loan_status"
    __table_args__ = (
        CheckConstraint("state IN ('borrowed', 'returned')", name="ck_nsmart_loan_status_state"),
    )

    equipment_id: Mapped[uuid.UUID] = mapped_column(Uuid, nullable=False, unique=True, index=True)
    bcm_code: Mapped[str] = mapped_column(String(100), nullable=False)
    state: Mapped[str] = mapped_column(String(10), nullable=False)
    slip_no: Mapped[str | None] = mapped_column(String(64), nullable=True)
    department: Mapped[str | None] = mapped_column(String(100), nullable=True)
    read_at: Mapped[datetime] = mapped_column(UTCDateTime, nullable=False)
    received_at: Mapped[datetime] = mapped_column(UTCDateTime, server_default=func.now(), nullable=False)
