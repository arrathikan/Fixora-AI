from datetime import datetime
from typing import Literal
from uuid import UUID

from pydantic import BaseModel, ConfigDict, StrictBool, model_validator

AiLanguage = Literal["en", "ta", "si"]
ClientPlatform = Literal["web", "ios", "android"]
LiveStatus = Literal[
    "created",
    "connecting",
    "active",
    "paused",
    "disconnected",
    "reconnecting",
    "completed",
    "cancelled",
    "failed",
    "expired",
]


class SessionCreate(BaseModel):
    model_config = ConfigDict(extra="forbid")

    device_id: UUID
    client_platform: ClientPlatform
    camera_consent: StrictBool
    microphone_consent: StrictBool
    ai_consent: StrictBool = False
    ai_language: AiLanguage | None = None

    @model_validator(mode="after")
    def require_consent(self):
        if not (self.camera_consent or self.microphone_consent):
            raise ValueError("Consent to at least one media source is required")
        return self


class SessionInfo(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: UUID
    device_id: UUID
    status: LiveStatus
    client_platform: ClientPlatform
    camera_consent: bool
    microphone_consent: bool
    ai_consent: bool = False
    ai_language: AiLanguage | None = None
    ai_provider: str | None = None
    ai_model: str | None = None
    ai_connections: int = 0
    ai_input_tokens: int = 0
    ai_output_tokens: int = 0
    ai_total_tokens: int = 0
    started_at: datetime
    connected_at: datetime | None
    ended_at: datetime | None
    termination_reason: str | None
    created_at: datetime
    updated_at: datetime
    expires_at: datetime


class SessionList(BaseModel):
    items: list[SessionInfo]
    total: int
    limit: int
    offset: int


class ConnectionTicket(BaseModel):
    ticket: str
    expires_at: datetime


class SessionEnd(BaseModel):
    model_config = ConfigDict(extra="forbid")

    reason: Literal["user_ended", "cancelled"] = "user_ended"
