"""PostgreSQL operations. All family changes serialize on the owning user row."""

from datetime import datetime
from uuid import UUID

from sqlalchemy import select, update
from sqlalchemy.dialects.postgresql import insert
from sqlalchemy.ext.asyncio import AsyncSession

from app.db.models import Device, RefreshToken, Session, User


class Repository:
    def __init__(self, db: AsyncSession):
        self.db = db

    async def lock_account(self, phone: str, now: datetime) -> User:
        await self.db.execute(
            insert(User).values(phone_number=phone, phone_verified_at=now)
            .on_conflict_do_nothing(index_elements=[User.phone_number])
        )
        return await self.db.scalar(select(User).where(User.phone_number == phone).with_for_update())

    async def lock_user(self, user_id: UUID):
        return await self.db.scalar(select(User).where(User.id == user_id).with_for_update())

    async def lock_token_owner(self, hashed: bytes):
        # Select only the owner. Read token state in a NEW statement after the
        # lock is held, so a waiting refresh observes the winner's commit.
        return await self.db.scalar(
            select(User).join(Device).join(Session).join(RefreshToken)
            .where(RefreshToken.token_hash == hashed).with_for_update(of=User)
        )

    async def token(self, hashed: bytes):
        return await self.db.scalar(select(RefreshToken).where(RefreshToken.token_hash == hashed))

    async def installation(self, user_id: UUID, installation_id: UUID):
        return await self.db.scalar(select(Device).where(
            Device.user_id == user_id, Device.installation_id == installation_id
        ))

    async def open_sessions(self, user_id: UUID):
        rows = await self.db.execute(
            select(Session, Device).join(Device).where(
                Device.user_id == user_id, Session.revoked_at.is_(None)
            ).order_by(Session.last_used_at.desc(), Session.id)
        )
        return [(session, device) for session, device in rows]

    async def revoke(self, ids: list[UUID], reason: str, now: datetime):
        if not ids:
            return
        await self.db.execute(update(Session).where(
            Session.id.in_(ids), Session.revoked_at.is_(None)
        ).values(revoked_at=now, revocation_reason=reason))
        await self.db.execute(update(RefreshToken).where(
            RefreshToken.session_id.in_(ids), RefreshToken.revoked_at.is_(None)
        ).values(revoked_at=now))

    async def save(self, record):
        self.db.add(record)
        await self.db.flush()
