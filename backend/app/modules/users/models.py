from datetime import datetime
from uuid import UUID, uuid4

from sqlalchemy import Boolean, CheckConstraint, DateTime, String, func, true
from sqlalchemy.orm import Mapped, mapped_column

from app.db.session import Base


class User(Base):
    __tablename__ = "users"
    __table_args__ = (
        CheckConstraint("phone_number ~ '^[+][1-9][0-9]{1,14}$'", name="ck_users_phone"),
        CheckConstraint("username ~ '^[a-z0-9_]{5,32}$'", name="ck_users_username"),
        CheckConstraint("length(trim(display_name)) > 0", name="ck_users_display_name"),
        # Both fields are absent between phone verification and onboarding.
        CheckConstraint("(username IS NULL) = (display_name IS NULL)", name="ck_users_profile_pair"),
    )

    id: Mapped[UUID] = mapped_column(primary_key=True, default=uuid4)
    phone_number: Mapped[str] = mapped_column(String(16), unique=True)
    username: Mapped[str | None] = mapped_column(String(32), unique=True)
    display_name: Mapped[str | None] = mapped_column(String(64))
    bio: Mapped[str | None] = mapped_column(String(160))
    is_active: Mapped[bool] = mapped_column(Boolean, server_default=true())
    phone_verified_at: Mapped[datetime] = mapped_column(DateTime(timezone=True))
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), onupdate=func.now()
    )
