from datetime import datetime
from uuid import UUID

from sqlalchemy import CheckConstraint, DateTime, ForeignKey, Index, String, func, text
from sqlalchemy.orm import Mapped, mapped_column

from app.db.session import Base


class DeviceIdentity(Base):
    __tablename__ = "device_identities"
    __table_args__ = (
        Index("uq_identity_live", "device_id", unique=True, postgresql_where=text("revoked_at IS NULL")),
        CheckConstraint("octet_length(public_key) = 32 AND octet_length(fingerprint) = 32"),
        CheckConstraint("algorithm = 'Ed25519' AND credential_version = 1"),
    )

    id: Mapped[UUID] = mapped_column(primary_key=True)
    device_id: Mapped[UUID] = mapped_column(ForeignKey("devices.id"))
    algorithm: Mapped[str] = mapped_column(String(16), default="Ed25519")
    public_key: Mapped[bytes] = mapped_column(unique=True)
    fingerprint: Mapped[bytes] = mapped_column(unique=True)
    credential: Mapped[bytes]
    credential_version: Mapped[int] = mapped_column(default=1)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())
    registered_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    revoked_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    revocation_reason: Mapped[str | None] = mapped_column(String(40))


class Challenge(Base):
    __tablename__ = "device_identity_challenges"
    __table_args__ = (
        Index("uq_identity_challenge_live", "device_id", unique=True,
              postgresql_where=text("consumed_at IS NULL")),
    )

    id: Mapped[UUID] = mapped_column(primary_key=True)
    identity_id: Mapped[UUID] = mapped_column(ForeignKey("device_identities.id"))
    device_id: Mapped[UUID] = mapped_column(ForeignKey("devices.id"))
    session_id: Mapped[UUID] = mapped_column(ForeignKey("sessions.id"))
    challenge_hash: Mapped[bytes]
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())
    expires_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), index=True)
    consumed_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
