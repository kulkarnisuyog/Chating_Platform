from uuid import UUID

from fastapi import APIRouter, Depends, Request, Response

from app.core.ingress import client_ip
from app.modules.auth.schemas import (
    AccessResponse, DevelopmentChallenge, OtpRequest, OtpVerification, SessionInfo,
)
from app.modules.auth.web import bearer, cookie_options, deliver, refresh_cookie, require_origin

router = APIRouter(prefix="/api/v1", tags=["Authentication"])
web_only = [Depends(require_origin)]


@router.post("/auth/otp/request", status_code=202)
async def issue(data: OtpRequest, request: Request) -> DevelopmentChallenge:
    return await request.app.state.otp.issue(data.phone, client_ip(request))


@router.post("/auth/otp/verify", dependencies=web_only)
async def verify(data: OtpVerification, request: Request, response: Response) -> AccessResponse:
    grant = await request.app.state.auth.login(data, client_ip(request))
    return deliver(request, response, grant)


@router.post("/auth/refresh", dependencies=web_only)
async def refresh(request: Request, response: Response) -> AccessResponse:
    grant = await request.app.state.auth.refresh(refresh_cookie(request))
    return deliver(request, response, grant)


@router.post("/auth/logout", dependencies=web_only, status_code=204)
async def logout(request: Request, response: Response):
    await request.app.state.auth.logout(refresh_cookie(request))
    response.delete_cookie(**cookie_options(request))


@router.get("/sessions")
async def sessions(request: Request, access: str = Depends(bearer)) -> list[SessionInfo]:
    return await request.app.state.auth.manage(access, "list")


@router.post("/auth/logout-all", dependencies=web_only, status_code=204)
async def logout_all(request: Request, response: Response, access: str = Depends(bearer)):
    await request.app.state.auth.manage(access, "all")
    response.delete_cookie(**cookie_options(request))


@router.post("/sessions/revoke-others", status_code=204)
async def revoke_others(request: Request, access: str = Depends(bearer)):
    await request.app.state.auth.manage(access, "others")


@router.delete("/sessions/{session_id}", status_code=204)
async def revoke(session_id: UUID, request: Request, access: str = Depends(bearer)):
    await request.app.state.auth.manage(access, "one", session_id)
