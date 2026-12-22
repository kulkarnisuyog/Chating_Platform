from uuid import UUID

from fastapi import HTTPException
from sqlalchemy.exc import IntegrityError

from app.modules.auth.sessions import Account
from app.modules.users import repository
from app.modules.users.schemas import (
    MyProfile, ProfileUpdate, PublicProfile, SearchEntry, SearchPage,
)


def own_profile(account: Account) -> MyProfile:
    user = account.user
    return MyProfile(
        id=user.id, phone_number=user.phone_number, username=user.username,
        display_name=user.display_name, bio=user.bio, is_active=user.is_active,
        onboarding_required=user.username is None,
    )


async def edit(account: Account, changes: ProfileUpdate) -> MyProfile:
    user = account.user
    if user.username is None and not (changes.username and changes.display_name):
        raise HTTPException(422, "Supply both username and display name to complete onboarding")
    if changes.username is not None:
        if user.username is not None and user.username != changes.username:
            raise HTTPException(409, "Username cannot be changed")
        user.username = changes.username
    if changes.display_name is not None:
        user.display_name = changes.display_name
    if "bio" in changes.model_fields_set:
        user.bio = changes.bio
    try:
        await account.repo.save(user)
    except IntegrityError as error:
        constraint = getattr(error.orig.__cause__, "constraint_name", None)
        if constraint in {"users_username_key", "username_reserved"}:
            raise HTTPException(409, "Username unavailable") from None
        raise
    return own_profile(account)


async def lookup(account: Account, user_id: UUID) -> PublicProfile:
    row = await repository.public_profile(account.repo.db, user_id)
    if row is None:
        raise HTTPException(404, "Profile not found")
    return PublicProfile(**row)


async def search(account: Account, q: str, cursor: str | None, limit: int) -> SearchPage:
    prefix = q.removeprefix("@").lower()
    if cursor is not None and not cursor.startswith(prefix):
        raise HTTPException(422, "Cursor does not match search")
    rows = await repository.search(account.repo.db, account.user.id, prefix, cursor, limit)
    items = [SearchEntry(**row) for row in rows[:limit]]
    return SearchPage(items=items, next_cursor=items[-1].username if len(rows) > limit else None)
