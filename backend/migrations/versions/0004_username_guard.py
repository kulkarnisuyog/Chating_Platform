"""Protect assigned usernames without changing existing account data."""

from alembic import op

revision = "0004"
down_revision = "0003"


def upgrade():
    op.execute("""
        CREATE FUNCTION guard_username() RETURNS trigger LANGUAGE plpgsql AS $$
        DECLARE
            compact text;
        BEGIN
            IF TG_OP = 'UPDATE' AND OLD.username IS NOT NULL THEN
                IF NEW.username IS DISTINCT FROM OLD.username THEN
                    RAISE EXCEPTION 'Username already assigned'
                        USING ERRCODE = '23514', CONSTRAINT = 'username_immutable';
                END IF;
                RETURN NEW;
            END IF;
            compact := regexp_replace(NEW.username, '[0-9_]', '', 'g');
            IF compact ~ '^(admin|support|relay|staff|moderator|official|helpdesk|security|system)'
                OR compact ~ '(admin|administrator|support|staff|moderator|official|helpdesk|relay)$'
                OR compact IN ('root', 'owner', 'team', 'help', 'mod', 'verified', 'service') THEN
                RAISE EXCEPTION 'Username reserved'
                    USING ERRCODE = '23514', CONSTRAINT = 'username_reserved';
            END IF;
            RETURN NEW;
        END;
        $$
    """)
    op.execute("""
        CREATE TRIGGER users_guard_username BEFORE INSERT OR UPDATE OF username ON users
        FOR EACH ROW EXECUTE FUNCTION guard_username()
    """)


def downgrade():
    op.execute("DROP TRIGGER users_guard_username ON users")
    op.execute("DROP FUNCTION guard_username()")
