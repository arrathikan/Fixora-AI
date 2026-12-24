"""Frozen schema shared with migration 0006. Extend via subsequent migrations."""

import sqlalchemy as sa
from sqlalchemy.dialects.postgresql import JSONB, TSVECTOR
from sqlalchemy.types import UserDefinedType


class Vector(UserDefinedType):
    cache_ok = True

    def get_col_spec(self, **kw):
        return "extensions.vector(384)"


def schema(metadata: sa.MetaData) -> dict[str, sa.Table]:
    tables = {}

    def table(name, *fields):
        tables[name] = sa.Table(
            "knowledge_" + name,
            metadata,
            sa.Column("id", sa.Uuid, primary_key=True),
            *fields,
            schema="fixora",
        )
        # Preserve the PostgreSQL default names used by 0006 in runtime metadata too.
        for constraint in tables[name].constraints:
            if isinstance(constraint, sa.UniqueConstraint):
                columns = "_".join(column.name for column in constraint.columns)
                constraint.name = sa.schema.conv(f"knowledge_{name}_{columns}_key")
        return tables[name]

    def field(name, typ=sa.Text, nullable=False, **kw):
        return sa.Column(name, typ, nullable=nullable, **kw)

    def ref(name, target):
        return sa.Column(
            name, sa.Uuid, sa.ForeignKey(f"fixora.{target}.id"), nullable=False, index=True
        )

    def stamp(name):
        return field(name, sa.DateTime(timezone=True), server_default=sa.func.now())

    table(
        "source",
        field("source_type"),
        field("source_url", nullable=True),
        field("license"),
        field("permission_confirmed", sa.Boolean),
        sa.CheckConstraint("permission_confirmed AND length(license) > 0", name="permission"),
    )
    table(
        "document",
        field("identity", sa.String(64), unique=True),
        field("title"),
        field("kind"),
        field("category"),
        field("manufacturer"),
        field("model"),
        field("variant", nullable=True),
        field("region"),
        field("language"),
    )
    version = table(
        "version",
        ref("document_id", "knowledge_document"),
        ref("source_id", "knowledge_source"),
        field("version"),
        field("publication_date", sa.Date, True),
        field("checksum", sa.String(64)),
        field("filename"),
        field("content", sa.LargeBinary),
        field("uploader_id", sa.Uuid),
        stamp("ingested_at"),
        field("status"),
        field("review_status"),
        field("risk", nullable=True),
        field("warning", nullable=True),
        field("published_at", sa.DateTime(timezone=True), True),
        field("pipeline", nullable=True),
        sa.UniqueConstraint("document_id", "version"),
        sa.UniqueConstraint("document_id", "checksum"),
        sa.CheckConstraint("octet_length(content) BETWEEN 1 AND 6291456", name="bytes"),
        sa.CheckConstraint(
            (
                "status IN ('uploaded','queued','processing','parsed','index"
                "ed','pending_review','published','failed','archived')"
            ),
            name="status",
        ),
        sa.CheckConstraint("review_status IN ('pending','approved','rejected')", name="review"),
        sa.CheckConstraint(
            (
                "status <> 'published' OR (review_status = 'approved' AND "
                "risk IS NOT NULL AND published_at IS NOT NULL)"
            ),
            name="published",
        ),
        sa.CheckConstraint(
            "risk IN ('information','maintenance','professional','restricted')", name="risk"
        ),
    )
    sa.Index(
        "uq_knowledge_current",
        version.c.document_id,
        unique=True,
        postgresql_where=version.c.status == "published",
    )
    scope = table(
        "scope",
        ref("version_id", "knowledge_version"),
        field("category"),
        field("manufacturer"),
        field("model"),
        field("variant"),
        field("region"),
        sa.UniqueConstraint("version_id", "model", "variant", "region"),
    )
    sa.Index(
        "ix_knowledge_identity",
        scope.c.category,
        scope.c.manufacturer,
        scope.c.model,
        scope.c.variant,
        scope.c.region,
    )
    table(
        "job",
        ref("version_id", "knowledge_version"),
        field("status"),
        field("attempts", sa.Integer),
        field("progress", sa.Integer),
        field("error", nullable=True),
        stamp("created_at"),
        stamp("updated_at"),
        field("lease_until", sa.DateTime(timezone=True), True),
        field("claim", sa.Uuid, True),
        field("metrics", JSONB, True),
        sa.CheckConstraint("attempts >= 0 AND progress BETWEEN 0 AND 100", name="bounds"),
    )
    table(
        "review",
        ref("version_id", "knowledge_version"),
        field("reviewer_id", sa.Uuid),
        stamp("created_at"),
        field("decision"),
        field("notes"),
        field("selection", JSONB),
    )
    table(
        "embedding",
        field("fingerprint", sa.String(64), unique=True),
        field("model"),
        field("revision"),
        field("dimension", sa.Integer),
        field("embedding", Vector()),
        stamp("created_at"),
        sa.CheckConstraint("dimension=384", name="dimension"),
    )
    chunk = table(
        "chunk",
        ref("version_id", "knowledge_version"),
        ref("embedding_id", "knowledge_embedding"),
        field("position", sa.Integer),
        field("checksum", sa.String(64)),
        field("section"),
        field("page_start", sa.Integer, True),
        field("page_end", sa.Integer, True),
        field("kind"),
        field("text"),
        field("warning", nullable=True),
        field("quality"),
        field("approved", sa.Boolean),
        field("lexical", TSVECTOR, server_default=sa.text("''::tsvector")),
        sa.CheckConstraint(
            "page_start IS NULL OR (page_start>0 AND page_end>=page_start)", name="pages"
        ),
        sa.UniqueConstraint("version_id", "position"),
    )
    sa.Index("ix_knowledge_terms", chunk.c.lexical, postgresql_using="gin")
    table(
        "figure",
        ref("chunk_id", "knowledge_chunk"),
        field("position", sa.Integer),
        field("page", sa.Integer, True),
        field("caption"),
        field("png", sa.LargeBinary),
        sa.UniqueConstraint("chunk_id", "position"),
    )
    table(
        "code",
        ref("chunk_id", "knowledge_chunk"),
        field("identifier", index=True),
        sa.UniqueConstraint("chunk_id", "identifier"),
    )
    return tables
