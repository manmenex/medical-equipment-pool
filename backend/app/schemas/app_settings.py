import uuid

from pydantic import BaseModel, ConfigDict, field_validator

MAX_ITEMS = 30
MAX_REASON_LENGTH = 40

DEFAULT_CORRECTION_REASONS = ["เสีย", "มีปัญหา", "ผิดเครื่อง", "คีย์ผิด"]


class QuickPresets(BaseModel):
    ward_ids: list[uuid.UUID]
    correction_reasons: list[str]


class QuickPresetsUpdate(BaseModel):
    """Both sections optional; an omitted section is left unchanged."""

    model_config = ConfigDict(extra="forbid")

    ward_ids: list[uuid.UUID] | None = None
    correction_reasons: list[str] | None = None

    @field_validator("ward_ids")
    @classmethod
    def _wards(cls, v):
        if v is None:
            return v
        if len(v) > MAX_ITEMS:
            raise ValueError(f"at most {MAX_ITEMS} wards")
        if len(set(v)) != len(v):
            raise ValueError("duplicate ward ids")
        return v

    @field_validator("correction_reasons")
    @classmethod
    def _reasons(cls, v):
        if v is None:
            return v
        if len(v) > MAX_ITEMS:
            raise ValueError(f"at most {MAX_ITEMS} reasons")
        cleaned = [r.strip() for r in v]
        if any(not r for r in cleaned):
            raise ValueError("reasons must be non-empty")
        if any(len(r) > MAX_REASON_LENGTH for r in cleaned):
            raise ValueError(f"reason longer than {MAX_REASON_LENGTH} characters")
        if len({r.casefold() for r in cleaned}) != len(cleaned):
            raise ValueError("duplicate reasons")
        return cleaned
