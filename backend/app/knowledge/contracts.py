"""Input contracts for the knowledge service. All device and reviewer IDs come from auth."""

import base64
import binascii
import re
from datetime import date
from typing import Annotated, Literal
from urllib.parse import urlsplit
from uuid import UUID

from pydantic import BaseModel, ConfigDict, Field, StrictBool, StringConstraints, model_validator

from app.knowledge.embeddings import normalize
from app.schemas.devices import DeviceCategory

Label = Annotated[
    str,
    StringConstraints(
        min_length=1,
        max_length=120,
        strip_whitespace=True,
        pattern=r"^[^\x00-\x1f\x7f\u202a-\u202e\u2066-\u2069]+$",
    ),
]
Language = Literal["en", "ta", "si"]
MAX_BYTES = 6 * 1024 * 1024
MAX_BODY = MAX_BYTES * 4 // 3 + 32 * 1024
Code = Annotated[
    str, StringConstraints(strip_whitespace=True, pattern=r"^[a-zA-Z0-9][a-zA-Z0-9./:_+-]{0,39}$")
]


class Contract(BaseModel):
    model_config = ConfigDict(extra="forbid", str_strip_whitespace=True, hide_input_in_errors=True)


class Upload(Contract):
    title: Label
    kind: Literal[
        "manual",
        "service",
        "troubleshooting",
        "maintenance",
        "specification",
        "error_codes",
        "diagram",
        "safety",
        "parts",
        "technician",
    ]
    manufacturer: Annotated[Label, Field(max_length=100)]
    category: DeviceCategory
    model: Label
    variant: Label | None = None
    compatible_models: list[Label] = Field(default_factory=list, max_length=64)
    language: Language
    region: Label
    version: Label
    publication_date: date | None = None
    source_url: str | None = Field(default=None, max_length=512)
    source_type: Literal["manufacturer", "technician", "third_party"]
    license: str = Field(min_length=1, max_length=2000, pattern=r"^[^\x00-\x1f]+$")
    permission_confirmed: StrictBool
    filename: str = Field(
        min_length=3, max_length=180, pattern=r"^[\w .()-]+\.(pdf|docx|md|markdown|json|csv)$"
    )
    content_base64: str = Field(min_length=4, max_length=MAX_BYTES * 4 // 3, repr=False)

    @model_validator(mode="after")
    def validate_origin(self):
        if not self.permission_confirmed or ".." in self.filename or self.filename.startswith("."):
            raise ValueError("invalid_source")
        if self.source_url:
            origin = urlsplit(self.source_url)
            if (
                origin.scheme != "https"
                or not origin.hostname
                or origin.username is not None
                or origin.password is not None
                or origin.query
                or origin.fragment
                or origin.port not in (443, None)
                or "\\" in self.source_url
                or any(ord(x) < 33 for x in self.source_url)
            ):
                raise ValueError("invalid_url")
        if self.source_type == "manufacturer" and not self.source_url:
            raise ValueError("manufacturer_url_required")
        if self.publication_date and self.publication_date > date.today():
            raise ValueError("future_publication")
        if len({normalize(m) for m in self.models}) != len(self.models):
            raise ValueError("duplicate_model")
        if any(
            m in {"*", "-", "unknown", "n/a", "all", "any", "?"}
            for m in map(normalize, self.models)
        ):
            raise ValueError("exact_model_required")
        return self

    @property
    def models(self):
        return [self.model, *self.compatible_models]

    def decode(self) -> bytes:
        try:
            raw = base64.b64decode(self.content_base64, validate=True)
        except (ValueError, binascii.Error):
            raise ValueError("invalid_encoding") from None
        if not 1 <= len(raw) <= MAX_BYTES:
            raise ValueError("invalid_length")
        suffix = self.filename.rsplit(".", 1)[1]
        if suffix == "pdf" and not raw.startswith(b"%PDF-"):
            raise ValueError("invalid_pdf")
        if suffix == "docx" and not raw.startswith(b"PK\x03\x04"):
            raise ValueError("invalid_docx")
        if suffix not in ("pdf", "docx") and (
            b"\0" in raw or raw.startswith((b"PK\x03\x04", b"%PDF-"))
        ):
            raise ValueError("invalid_text")
        return raw


class Review(Contract):
    decision: Literal["approve", "reject"]
    risk: Literal["information", "maintenance", "professional", "restricted"]
    notes: str = Field(min_length=1, max_length=2000)
    warning: str | None = Field(default=None, min_length=3, max_length=1000)
    approved_chunk_ids: list[UUID] = Field(default_factory=list, max_length=256)

    @model_validator(mode="after")
    def check_selection(self):
        if self.decision == "approve":
            if not self.approved_chunk_ids or self.risk == "maintenance" and not self.warning:
                raise ValueError("select_reviewed_chunks_and_prerequisites")
        elif self.approved_chunk_ids:
            raise ValueError("invalid_selection")
        return self


class Search(Contract):
    device_id: UUID
    query: str = Field(min_length=1, max_length=512, pattern=r"^[^\x00-\x1f\x7f]+$")
    language: Language = "en"
    error_code: Code | None = None
    region: Label = "global"
    intent: Literal[
        "any", "error", "diagram", "maintenance", "specification", "safety", "parts"
    ] = "any"

    @model_validator(mode="after")
    def useful_query(self):
        if not re.search(r"\w", self.query):
            raise ValueError("empty_query")
        return self
