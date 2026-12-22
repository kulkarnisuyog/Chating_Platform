from typing import Annotated
from uuid import UUID

from fastapi import APIRouter, Query

from app.modules.auth.dependencies import Current, limited
from app.modules.auth.sessions import Account
from app.modules.users import service
from app.modules.users.schemas import MyProfile, ProfileUpdate, PublicProfile, SearchPage

router = APIRouter(prefix="/api/v1/users", tags=["Profiles"])


@router.get("/me")
async def me(account: Current) -> MyProfile:
    return service.own_profile(account)


@router.patch("/me")
async def update(changes: ProfileUpdate, account: Annotated[Account, limited("profile")]) -> MyProfile:
    return await service.edit(account, changes)


@router.get("/search")
async def search(
    account: Annotated[Account, limited("search", onboarded=True)],
    q: Annotated[str, Query(pattern=r"^@?[a-zA-Z0-9_]{3,32}$")],
    cursor: Annotated[str | None, Query(pattern=r"^[a-z0-9_]{5,32}$")] = None,
    limit: Annotated[int, Query(ge=1, le=20)] = 20,
) -> SearchPage:
    return await service.search(account, q, cursor, limit)


@router.get("/{user_id}")
async def profile(user_id: UUID, account: Annotated[Account, limited("lookup", onboarded=True)]) -> PublicProfile:
    return await service.lookup(account, user_id)
