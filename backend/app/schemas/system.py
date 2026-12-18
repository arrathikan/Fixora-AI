from typing import Literal
from uuid import UUID

from pydantic import BaseModel


class SuccessResponse[T](BaseModel):
    data: T
    error: None = None
    request_id: UUID


class ErrorDetail(BaseModel):
    code: str
    message: str


class ErrorResponse(BaseModel):
    data: None = None
    error: ErrorDetail
    request_id: UUID


class HealthInfo(BaseModel):
    status: Literal["ok"] = "ok"
    service: str


class ReadinessInfo(BaseModel):
    status: Literal["ready"] = "ready"


class VersionInfo(BaseModel):
    service: str
    version: str
    api_version: str
