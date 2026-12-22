"""Account identity, devices, sessions and refresh history."""

from alembic import op
import sqlalchemy as sa

revision = "0002"
down_revision = "0001"


def primary_id():
    return sa.Column("id", sa.Uuid(), primary_key=True)


def timestamp(name, *, default_now=False, nullable=False):
    return sa.Column(name, sa.DateTime(timezone=True), nullable=nullable,
                     server_default=sa.func.now() if default_now else None)


def upgrade():
    op.create_table(
        "users", primary_id(),
        sa.Column("phone_number", sa.String(16), nullable=False, unique=True),
        sa.Column("username", sa.String(32), unique=True),
        sa.Column("display_name", sa.String(64)),
        sa.Column("bio", sa.String(160)),
        sa.Column("is_active", sa.Boolean(), nullable=False, server_default=sa.true()),
        timestamp("phone_verified_at"), timestamp("created_at", default_now=True),
        timestamp("updated_at", default_now=True),
        sa.CheckConstraint("phone_number ~ '^[+][1-9][0-9]{1,14}$'", name="ck_users_phone"),
        sa.CheckConstraint("username ~ '^[a-z0-9_]{5,32}$'", name="ck_users_username"),
        sa.CheckConstraint("length(trim(display_name)) > 0", name="ck_users_display_name"),
        sa.CheckConstraint("(username IS NULL) = (display_name IS NULL)", name="ck_users_profile_pair"),
    )
    op.create_table(
        "devices", primary_id(),
        sa.Column("user_id", sa.Uuid(), sa.ForeignKey("users.id"), nullable=False),
        sa.Column("installation_id", sa.Uuid(), nullable=False),
        sa.Column("device_name", sa.String(100), nullable=False),
        sa.Column("platform", sa.String(20), nullable=False),
        timestamp("created_at", default_now=True), timestamp("last_seen_at", default_now=True),
        timestamp("revoked_at", nullable=True),
        sa.UniqueConstraint("user_id", "installation_id", name="uq_devices_user_installation"),
        sa.CheckConstraint("platform IN ('web', 'android', 'ios', 'desktop')", name="ck_devices_platform"),
    )
    op.execute("""
        CREATE FUNCTION prevent_device_reactivation() RETURNS trigger LANGUAGE plpgsql AS $$
        BEGIN
            IF OLD.revoked_at IS NOT NULL AND NEW IS DISTINCT FROM OLD THEN
                RAISE EXCEPTION 'Revoked devices are immutable' USING ERRCODE = '23514';
            END IF;
            RETURN NEW;
        END;
        $$
    """)
    op.execute("""
        CREATE TRIGGER devices_no_reactivation BEFORE UPDATE ON devices
        FOR EACH ROW EXECUTE FUNCTION prevent_device_reactivation()
    """)
    op.create_table(
        "sessions", primary_id(),
        sa.Column("device_id", sa.Uuid(), sa.ForeignKey("devices.id"), nullable=False, index=True),
        timestamp("created_at", default_now=True), timestamp("last_used_at", default_now=True),
        timestamp("expires_at"), timestamp("revoked_at", nullable=True),
        sa.Column("revocation_reason", sa.String(40)),
    )
    op.create_index("ix_sessions_expires_at", "sessions", ["expires_at"])
    op.create_index("uq_sessions_active_device", "sessions", ["device_id"],
                    unique=True, postgresql_where=sa.text("revoked_at IS NULL"))
    op.create_table(
        "refresh_tokens", primary_id(),
        sa.Column("session_id", sa.Uuid(), sa.ForeignKey("sessions.id"), nullable=False, index=True),
        sa.Column("token_hash", sa.LargeBinary(), nullable=False, unique=True),
        timestamp("created_at", default_now=True), timestamp("expires_at"),
        timestamp("used_at", nullable=True), timestamp("revoked_at", nullable=True),
        sa.Column("replaced_by_id", sa.Uuid(), sa.ForeignKey("refresh_tokens.id")),
    )
    op.create_index("ix_refresh_tokens_expires_at", "refresh_tokens", ["expires_at"])


def downgrade():
    op.drop_table("refresh_tokens")
    op.drop_table("sessions")
    op.drop_table("devices")
    op.execute("DROP FUNCTION prevent_device_reactivation()")
    op.drop_table("users")
