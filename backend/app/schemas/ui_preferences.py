from typing import Literal

from pydantic import BaseModel, ConfigDict, Field

HEX = r"^#[0-9a-fA-F]{6}$"


class FontPreference(BaseModel):
    """Per-user device-font choice (family names are validated client-side)."""

    model_config = ConfigDict(extra="forbid")

    thai: str | None = Field(default=None, max_length=64)
    latin: str | None = Field(default=None, max_length=64)
    weight: int = Field(ge=100, le=900, multiple_of=100)


class UiPreferences(BaseModel):
    """Personal theme. Unknown keys are rejected; every field is optional."""

    model_config = ConfigDict(extra="forbid")

    mode: Literal["system", "light", "dark", "custom"] | None = None
    bg: str | None = Field(default=None, pattern=HEX)
    surface: str | None = Field(default=None, pattern=HEX)
    text: str | None = Field(default=None, pattern=HEX)
    accent: str | None = Field(default=None, pattern=HEX)
    font_size: int | None = Field(default=None, ge=14, le=22)
    font_family: Literal["default", "system", "serif"] | None = None
    font: FontPreference | None = None
