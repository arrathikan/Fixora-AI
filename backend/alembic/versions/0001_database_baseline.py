"""Grant runtime access to application objects created by the migration owner."""

from alembic import op

revision = "0001"
down_revision = None
branch_labels = None
depends_on = None


def runtime_role() -> str:
    context = op.get_context()
    role = context.config.attributes["runtime_role"]
    return context.dialect.identifier_preparer.quote_identifier(role)


def upgrade() -> None:
    role = runtime_role()
    op.execute(f"GRANT USAGE ON SCHEMA fixora TO {role}")
    op.execute(
        "ALTER DEFAULT PRIVILEGES IN SCHEMA fixora "
        f"GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO {role}"
    )
    op.execute(f"ALTER DEFAULT PRIVILEGES IN SCHEMA fixora GRANT USAGE ON SEQUENCES TO {role}")


def downgrade() -> None:
    role = runtime_role()
    op.execute(f"ALTER DEFAULT PRIVILEGES IN SCHEMA fixora REVOKE USAGE ON SEQUENCES FROM {role}")
    op.execute(
        "ALTER DEFAULT PRIVILEGES IN SCHEMA fixora "
        f"REVOKE SELECT, INSERT, UPDATE, DELETE ON TABLES FROM {role}"
    )
    op.execute(f"REVOKE USAGE ON SCHEMA fixora FROM {role}")
