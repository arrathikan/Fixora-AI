"""Reviewable, versioned knowledge and exact pgvector search."""

import sqlalchemy as sa

from alembic import op
from app.knowledge.schema_v1 import schema

revision = "0006"
down_revision = "0005"
branch_labels = None
depends_on = None


def upgrade() -> None:
    tables = schema(sa.MetaData())
    for table in tables.values():
        table.create(op.get_bind())


def downgrade() -> None:
    for table in reversed(schema(sa.MetaData()).values()):
        table.drop(op.get_bind())
