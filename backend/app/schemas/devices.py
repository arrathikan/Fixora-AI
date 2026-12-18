from datetime import UTC, date, datetime
from typing import Annotated, Literal
from unicodedata import category as unicode_category
from uuid import UUID

from pydantic import BaseModel, BeforeValidator, ConfigDict, StringConstraints, model_validator

DeviceCategory = Literal["monitor", "printer", "computer", "phone", "tablet", "appliance", "other"]
ModelMatch = Literal["unreviewed", "ambiguous", "matched", "withdrawn"]
RecordKind = Literal["maintenance", "repair", "observation"]


def clean_text(value: object, *, multiline: bool = False) -> object:
    if not isinstance(value, str):
        return value
    if multiline:
        value = value.replace("\r\n", "\n").replace("\r", "\n")
    if any(
        unicode_category(character) in {"Cc", "Cs"} and not (multiline and character == "\n")
        for character in value
    ):
        raise ValueError("Text contains unsupported control characters")
    return value.strip()


def clean_optional_text(value: object) -> object:
    return clean_text(value) or None if isinstance(value, str) else value


def clean_notes(value: object) -> object:
    return clean_text(value, multiline=True) or None if isinstance(value, str) else value


def validate_date(value: object) -> date:
    # Require a calendar date rather than Pydantic's additional timestamp inputs.
    if isinstance(value, str):
        try:
            parsed = date.fromisoformat(value)
        except ValueError:
            raise ValueError("Use an ISO calendar date (YYYY-MM-DD)") from None
        if value != parsed.isoformat():
            raise ValueError("Use an ISO calendar date (YYYY-MM-DD)")
        value = parsed
    if type(value) is not date:
        raise ValueError("Use an ISO calendar date (YYYY-MM-DD)")
    if value > datetime.now(UTC).date():
        raise ValueError("Date must not be in the future")
    return value


Manufacturer = Annotated[
    str, StringConstraints(min_length=1, max_length=100), BeforeValidator(clean_text)
]
ShortText = Annotated[
    str, StringConstraints(min_length=1, max_length=120), BeforeValidator(clean_text)
]
OptionalText = Annotated[ShortText | None, BeforeValidator(clean_optional_text)]
Notes = Annotated[
    Annotated[str, StringConstraints(min_length=1, max_length=1000)] | None,
    BeforeValidator(clean_notes),
]
CalendarDate = Annotated[date, BeforeValidator(validate_date)]


class DeviceCreate(BaseModel):
    model_config = ConfigDict(extra="forbid")

    category: DeviceCategory
    manufacturer: Manufacturer
    model: ShortText
    variant: OptionalText = None
    nickname: OptionalText = None
    purchase_date: CalendarDate | None = None
    client_request_id: UUID | None = None


class DevicePatch(BaseModel):
    model_config = ConfigDict(extra="forbid")

    category: DeviceCategory | None = None
    manufacturer: Manufacturer | None = None
    model: ShortText | None = None
    variant: OptionalText = None
    nickname: OptionalText = None
    purchase_date: CalendarDate | None = None

    @model_validator(mode="after")
    def validate_changes(self) -> "DevicePatch":
        if not self.model_fields_set:
            raise ValueError("Provide at least one device field")
        if any(
            getattr(self, field) is None
            for field in {"category", "manufacturer", "model"} & self.model_fields_set
        ):
            raise ValueError("Category, manufacturer and model cannot be cleared")
        return self


class DeviceInfo(BaseModel):
    id: UUID
    category: DeviceCategory
    manufacturer: str
    model: str
    variant: str | None
    nickname: str | None
    purchase_date: date | None
    model_match: ModelMatch
    guidance_eligible: Literal[False] = False
    created_at: datetime
    updated_at: datetime


class DeviceList(BaseModel):
    items: list[DeviceInfo]
    total: int
    limit: int
    offset: int


class RecordCreate(BaseModel):
    model_config = ConfigDict(extra="forbid")

    kind: RecordKind
    title: ShortText
    notes: Notes = None
    occurred_on: CalendarDate
    client_request_id: UUID | None = None


class RecordInfo(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: UUID
    kind: RecordKind
    title: str
    notes: str | None
    occurred_on: date
    source: Literal["owner_reported"]
    created_at: datetime


class PassportInfo(BaseModel):
    device: DeviceInfo
    records: list[RecordInfo]
    total: int
    limit: int
    offset: int
