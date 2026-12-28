"""Schema only. The checkpoint service is confined to the isolated tests."""
from datetime import datetime
from uuid import UUID

from sqlalchemy import BigInteger, CheckConstraint, DateTime, ForeignKey, Index, String, text
from sqlalchemy.orm import Mapped, mapped_column

from app.db.session import Base


class Checkpoint(Base):
    __tablename__ = "state_checkpoints"
    __table_args__ = (
        CheckConstraint("revision >= 0 AND octet_length(commitment) = 32"),
        CheckConstraint("status IN ('READY','RESERVED','ARMED','BLOCKED','RETIRED')"),
    )
    id: Mapped[UUID] = mapped_column(primary_key=True)
    identity_id: Mapped[UUID] = mapped_column(ForeignKey("device_identities.id"), index=True)
    revision: Mapped[int] = mapped_column(BigInteger)
    commitment: Mapped[bytes]
    status: Mapped[str] = mapped_column(String(12))


class Fence(Base):
    __tablename__ = "continuity_metadata"
    state_id: Mapped[UUID] = mapped_column(ForeignKey("state_checkpoints.id"), primary_key=True)
    generation: Mapped[UUID]
    sequence: Mapped[int] = mapped_column(BigInteger)
    token: Mapped[UUID]


class Operation(Base):
    __tablename__ = "state_operations"
    __table_args__ = (
        Index("uq_state_pending", "state_id", unique=True,
              postgresql_where=text("status IN ('RESERVED','ARMED','BLOCKED')")),
        CheckConstraint("status IN ('RESERVED','ARMED','FINALIZED','ABANDONED','BLOCKED','RETIRED')"),
    )
    id: Mapped[UUID] = mapped_column(primary_key=True)
    state_id: Mapped[UUID] = mapped_column(ForeignKey("state_checkpoints.id"))
    reservation: Mapped[UUID] = mapped_column(unique=True)
    parent: Mapped[int] = mapped_column(BigInteger)
    commitment: Mapped[bytes]
    kind: Mapped[str] = mapped_column(String(16))
    input_hash: Mapped[bytes]
    status: Mapped[str] = mapped_column(String(12))
    expires_at: Mapped[datetime] = mapped_column(DateTime(timezone=True))


class Receipt(Base):
    __tablename__ = "state_receipts"
    __table_args__ = (Index("uq_state_successor", "state_id", "revision", unique=True),)
    operation_id: Mapped[UUID] = mapped_column(ForeignKey("state_operations.id"), primary_key=True)
    state_id: Mapped[UUID] = mapped_column(ForeignKey("state_checkpoints.id"))
    revision: Mapped[int] = mapped_column(BigInteger)
    commitment: Mapped[bytes]
    signature: Mapped[bytes]
