from uuid import UUID

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.db.models import Device


def registered(user_id: UUID):
    return select(Device).where(Device.user_id == user_id, Device.revoked_at.is_(None))


async def list_devices(db: AsyncSession, user_id: UUID):
    return await db.scalars(registered(user_id).order_by(Device.last_seen_at.desc(), Device.id))


async def owned_device(db: AsyncSession, user_id: UUID, device_id: UUID):
    return await db.scalar(registered(user_id).where(Device.id == device_id))
