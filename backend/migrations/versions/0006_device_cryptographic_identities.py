"""Reserve each device credential once and retain revoked bindings."""
from alembic import op

revision = "0006"
down_revision = "0005"


def upgrade():
    op.execute("""
        CREATE TABLE device_identities (
            id uuid PRIMARY KEY, device_id uuid NOT NULL REFERENCES devices(id),
            algorithm varchar(16) NOT NULL, public_key bytea NOT NULL UNIQUE,
            fingerprint bytea NOT NULL UNIQUE, credential bytea NOT NULL,
            credential_version integer NOT NULL,
            created_at timestamptz NOT NULL DEFAULT now(), registered_at timestamptz,
            revoked_at timestamptz, revocation_reason varchar(40),
            CHECK (octet_length(public_key) = 32 AND octet_length(fingerprint) = 32),
            CHECK (algorithm = 'Ed25519' AND credential_version = 1)
        )
    """)
    op.execute("CREATE UNIQUE INDEX uq_identity_live ON device_identities(device_id) WHERE revoked_at IS NULL")
    op.execute("""
        CREATE FUNCTION guard_device_identity() RETURNS trigger LANGUAGE plpgsql AS $$
        BEGIN
          IF OLD.revoked_at IS NOT NULL OR
             (OLD.registered_at IS NOT NULL AND NEW.registered_at IS DISTINCT FROM OLD.registered_at) OR
             ROW(OLD.id, OLD.device_id, OLD.public_key, OLD.fingerprint, OLD.credential)
             IS DISTINCT FROM ROW(NEW.id, NEW.device_id, NEW.public_key, NEW.fingerprint, NEW.credential)
          THEN RAISE EXCEPTION 'Immutable device binding' USING ERRCODE='23514';
          END IF;
          RETURN NEW;
        END;
        $$
    """)
    op.execute("""CREATE TRIGGER immutable_identity BEFORE UPDATE ON device_identities
                  FOR EACH ROW EXECUTE FUNCTION guard_device_identity()""")
    op.execute("""
        CREATE TABLE device_identity_challenges (
            id uuid PRIMARY KEY, identity_id uuid NOT NULL REFERENCES device_identities(id),
            device_id uuid NOT NULL REFERENCES devices(id), session_id uuid NOT NULL REFERENCES sessions(id),
            challenge_hash bytea NOT NULL, created_at timestamptz NOT NULL DEFAULT now(),
            expires_at timestamptz NOT NULL, consumed_at timestamptz
        )
    """)
    op.execute("""CREATE UNIQUE INDEX uq_identity_challenge_live
                  ON device_identity_challenges(device_id) WHERE consumed_at IS NULL""")
    op.create_index("ix_device_identity_challenges_expires_at", "device_identity_challenges", ["expires_at"])


def downgrade():
    op.drop_table("device_identity_challenges")
    op.drop_table("device_identities")
    op.execute("DROP FUNCTION guard_device_identity()")
