from typing import Annotated

from fastapi import Depends, HTTPException, Request

from app.modules.auth.sessions import Account
from app.modules.auth.web import bearer


async def authenticated(request: Request, access: str = Depends(bearer)):
    async with request.app.state.auth.authorized(access) as account:
        yield account


# Commit or roll back before the response is sent.
Current = Annotated[Account, Depends(authenticated, scope="function")]


def limited(action: str, *, onboarded: bool = False):
    async def authorize(request: Request, account: Current):
        if onboarded and account.user.username is None:
            raise HTTPException(403, "Complete your profile first")
        await request.app.state.limits.check(action, account.user.id)
        return account

    return Depends(authorize, scope="function")
