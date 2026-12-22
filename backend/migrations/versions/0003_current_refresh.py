"""Allow only one outstanding refresh token per session."""

from alembic import op
import sqlalchemy as sa

revision = "0003"
down_revision = "0002"


def upgrade():
    op.create_index(
        "uq_refresh_current", "refresh_tokens", ["session_id"], unique=True,
        postgresql_where=sa.text("used_at IS NULL AND revoked_at IS NULL"),
    )


def downgrade():
    op.drop_index("uq_refresh_current", table_name="refresh_tokens")
