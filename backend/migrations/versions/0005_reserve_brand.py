"""Reserve the Frap-E usernames without modifying existing assignments."""

from alembic import op

revision = "0005"
down_revision = "0004"


def upgrade():
    op.execute("""
        CREATE FUNCTION reserve_brand_username() RETURNS trigger LANGUAGE plpgsql AS $$
        BEGIN
            IF TG_OP = 'INSERT' OR OLD.username IS DISTINCT FROM NEW.username THEN
                RAISE EXCEPTION 'Username reserved'
                    USING ERRCODE = '23514', CONSTRAINT = 'username_reserved';
            END IF;
            RETURN NEW;
        END;
        $$
    """)
    op.execute("""
        CREATE TRIGGER users_reserve_brand BEFORE INSERT OR UPDATE OF username ON users
        FOR EACH ROW WHEN (NEW.username IN ('frape', 'frap_e'))
        EXECUTE FUNCTION reserve_brand_username()
    """)


def downgrade():
    op.execute("DROP TRIGGER users_reserve_brand ON users")
    op.execute("DROP FUNCTION reserve_brand_username()")
