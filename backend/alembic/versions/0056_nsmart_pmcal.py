"""nsmart_pmcal_jobs, nsmart_form_options, nsmart_sync_status (D52, PM/CAL PR2)

Revision ID: 0056_nsmart_pmcal
Revises: 0055_nsmart_devices
Create Date: 2026-12-14

PM/CAL work-order lines mirrored from N Smart by the connector worker, the
close-form dropdown choices, and the worker's last-run status per job. No
foreign key (see 0050). Holds no patient data.

Dialect-gated like 0002-0055 (SQLite test DBs are built from the models).
"""
from typing import Sequence, Union

import sqlalchemy as sa
from alembic import op

revision: str = "0056_nsmart_pmcal"
down_revision: Union[str, None] = "0055_nsmart_devices"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    if op.get_bind().dialect.name != "postgresql":
        return
    op.execute(sa.text(
        "CREATE TABLE IF NOT EXISTS nsmart_pmcal_jobs ("
        "id UUID PRIMARY KEY, job_key VARCHAR(200) NOT NULL, kind VARCHAR(3) NOT NULL, "
        "work_order VARCHAR(64) NOT NULL, item_no VARCHAR(64), bcm_code VARCHAR(100), bcm_key VARCHAR(100), "
        "equipment_name VARCHAR(255), department VARCHAR(255), brand VARCHAR(255), model VARCHAR(255), "
        "serial_number VARCHAR(255), risk_level VARCHAR(50), job_type VARCHAR(255), vendor VARCHAR(255), "
        "team VARCHAR(255), frequency_months INTEGER, plan_date DATE, distribute_date DATE, complete_date DATE, "
        "job_status VARCHAR(100), result VARCHAR(255), engineer_comments VARCHAR(2000), has_attachment BOOLEAN, "
        "synced_at TIMESTAMPTZ NOT NULL, "
        "CONSTRAINT ck_nsmart_pmcal_jobs_kind CHECK (kind IN ('PM', 'CAL')))"
    ))
    op.execute(sa.text("CREATE UNIQUE INDEX IF NOT EXISTS ix_nsmart_pmcal_jobs_job_key ON nsmart_pmcal_jobs (job_key)"))
    op.execute(sa.text("CREATE INDEX IF NOT EXISTS ix_nsmart_pmcal_jobs_kind ON nsmart_pmcal_jobs (kind)"))
    op.execute(sa.text("CREATE INDEX IF NOT EXISTS ix_nsmart_pmcal_jobs_bcm_key ON nsmart_pmcal_jobs (bcm_key)"))
    op.execute(sa.text("CREATE INDEX IF NOT EXISTS ix_nsmart_pmcal_jobs_plan_date ON nsmart_pmcal_jobs (plan_date)"))
    op.execute(sa.text(
        "CREATE TABLE IF NOT EXISTS nsmart_form_options ("
        "form VARCHAR(30) PRIMARY KEY, options JSON NOT NULL, synced_at TIMESTAMPTZ NOT NULL)"
    ))
    op.execute(sa.text(
        "CREATE TABLE IF NOT EXISTS nsmart_sync_status ("
        "job VARCHAR(30) PRIMARY KEY, last_started_at TIMESTAMPTZ, last_finished_at TIMESTAMPTZ, "
        "last_ok BOOLEAN, last_success_at TIMESTAMPTZ, last_error VARCHAR(500), counts JSON, "
        "worker_host VARCHAR(100), received_at TIMESTAMPTZ NOT NULL DEFAULT now())"
    ))


def downgrade() -> None:
    if op.get_bind().dialect.name != "postgresql":
        return
    op.execute(sa.text("DROP TABLE IF EXISTS nsmart_sync_status"))
    op.execute(sa.text("DROP TABLE IF EXISTS nsmart_form_options"))
    op.execute(sa.text("DROP TABLE IF EXISTS nsmart_pmcal_jobs"))
