from datetime import datetime
from typing import Literal
from uuid import UUID

from pydantic import BaseModel, ConfigDict, Field, field_validator, model_validator

from app.auth.tokens import Role

Language = Literal["en", "ta", "si"]
AccountStatus = Literal["active", "disabled"]


class ProfilePatch(BaseModel):
    model_config = ConfigDict(extra="forbid")

    display_name: str | None = Field(default=None, min_length=1, max_length=120)
    preferred_language: Language | None = None

    @field_validator("display_name", mode="before")
    @classmethod
    def validate_display_name(cls, value: str | None) -> str | None:
        if isinstance(value, str):
            if any(ord(character) < 32 or ord(character) == 127 for character in value):
                raise ValueError("Display name cannot contain control characters")
            return value.strip()
        return value

    @model_validator(mode="after")
    def validate_changes(self) -> "ProfilePatch":
        if not self.model_fields_set or any(
            getattr(self, name) is None for name in self.model_fields_set
        ):
            raise ValueError("Provide at least one non-null profile field")
        return self


class ProfileInfo(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: UUID
    identity_issuer: str
    identity_subject: str
    email: str
    display_name: str
    preferred_language: Language
    account_status: AccountStatus
    created_at: datetime
    updated_at: datetime
    roles: list[Role]


class AuthStatus(BaseModel):
    authenticated: Literal[True] = True
    identity_subject: str
    roles: list[Role]


class AccessCheck(BaseModel):
    allowed: Literal[True] = True
