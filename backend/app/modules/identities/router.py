from fastapi import APIRouter, Depends, HTTPException, Request
from pydantic import BaseModel, ConfigDict, Field, UUID4

from app.modules.auth.dependencies import Current
from app.modules.auth.web import require_origin
from app.modules.identities import service

router = APIRouter(prefix="/api/v1/devices/current/identity", tags=["Device identity"])


class Candidate(BaseModel):
    model_config = ConfigDict(extra="forbid")
    identity: UUID4
    public_key: str = Field(pattern=r"^[0-9a-f]{64}$")


class Proof(BaseModel):
    model_config = ConfigDict(extra="forbid")
    challenge_id: UUID4
    nonce: str = Field(pattern=r"^[0-9a-f]{64}$")
    signature: str = Field(pattern=r"^[0-9a-f]{128}$")


def enrolled_account(account: Current):
    if not account.user.username:
        raise HTTPException(403, "Complete your profile first")
    return account


@router.get("")
async def status(account=Depends(enrolled_account)):
    return service.describe(account, await service.binding(account))


@router.post("/challenge", dependencies=[Depends(require_origin)])
async def challenge(data: Candidate, request: Request, account=Depends(enrolled_account)):
    limits = request.app.state.limits
    await limits.check("identity-account", account.user.id)
    await limits.check("identity-device", account.identity.device_id)
    return await service.issue(account, data, request.app.state.auth.settings.identity_challenge_seconds)


@router.post("", dependencies=[Depends(require_origin)])
async def register(data: Proof, request: Request, account=Depends(enrolled_account)):
    await request.app.state.limits.check("identity-attempt", account.identity.device_id)
    return await service.register(account, data, request.app.state.auth.settings.web_origin)
