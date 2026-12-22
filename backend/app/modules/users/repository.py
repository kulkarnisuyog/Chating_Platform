from uuid import UUID

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.db.models import User


def visible_users():
    return select(User.id, User.username, User.display_name).where(
        User.is_active.is_(True), User.username.is_not(None), User.display_name.is_not(None)
    )


async def public_profile(db: AsyncSession, user_id: UUID):
    query = visible_users().add_columns(User.bio).where(User.id == user_id)
    return (await db.execute(query)).mappings().one_or_none()


async def search(db: AsyncSession, viewer: UUID, prefix: str, cursor: str | None, limit: int):
    query = visible_users().where(
        User.id != viewer, User.username.startswith(prefix, autoescape=True)
    )
    if cursor is not None:
        query = query.where(User.username > cursor)
    return (await db.execute(query.order_by(User.username).limit(limit + 1))).mappings().all()
