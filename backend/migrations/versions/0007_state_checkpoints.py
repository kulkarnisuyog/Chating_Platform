"""Empty checkpoint tables. No production routes or group state."""
from alembic import op

revision = "0007"
down_revision = "0006"


def upgrade():
    op.execute("""CREATE TABLE state_checkpoints (
        id uuid PRIMARY KEY, identity_id uuid NOT NULL REFERENCES device_identities(id),
        revision bigint NOT NULL, commitment bytea NOT NULL, status varchar(12) NOT NULL,
        CHECK (revision >= 0 AND octet_length(commitment) = 32),
        CHECK (status IN ('READY','RESERVED','ARMED','BLOCKED','RETIRED')))""")
    op.create_index("ix_state_checkpoints_identity_id", "state_checkpoints", ["identity_id"])
    op.execute("""CREATE TABLE continuity_metadata (
        state_id uuid PRIMARY KEY REFERENCES state_checkpoints(id),
        generation uuid NOT NULL, sequence bigint NOT NULL, token uuid NOT NULL)""")
    op.execute("""CREATE TABLE state_operations (
        id uuid PRIMARY KEY, state_id uuid NOT NULL REFERENCES state_checkpoints(id),
        reservation uuid NOT NULL UNIQUE, parent bigint NOT NULL, commitment bytea NOT NULL,
        kind varchar(16) NOT NULL, input_hash bytea NOT NULL, expires_at timestamptz NOT NULL,
        status varchar(12) NOT NULL CHECK (status IN
        ('RESERVED','ARMED','FINALIZED','ABANDONED','BLOCKED','RETIRED')))""")
    op.execute("""CREATE UNIQUE INDEX uq_state_pending ON state_operations(state_id)
                  WHERE status IN ('RESERVED','ARMED','BLOCKED')""")
    op.execute("""CREATE TABLE state_receipts (
        operation_id uuid PRIMARY KEY REFERENCES state_operations(id),
        state_id uuid NOT NULL REFERENCES state_checkpoints(id), revision bigint NOT NULL,
        commitment bytea NOT NULL, signature bytea NOT NULL)""")
    op.create_index("uq_state_successor", "state_receipts", ["state_id", "revision"], unique=True)
    op.execute("""CREATE FUNCTION immutable_receipt() RETURNS trigger LANGUAGE plpgsql AS $$
        BEGIN RAISE EXCEPTION 'Immutable checkpoint receipt' USING ERRCODE='23514'; END;
        $$""")
    op.execute("""CREATE TRIGGER guard_receipt BEFORE UPDATE OR DELETE ON state_receipts
                  FOR EACH ROW EXECUTE FUNCTION immutable_receipt()""")


def downgrade():
    op.drop_table("state_receipts")
    op.execute("DROP FUNCTION immutable_receipt()")
    op.drop_table("state_operations")
    op.drop_table("continuity_metadata")
    op.drop_table("state_checkpoints")
