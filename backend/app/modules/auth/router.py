from fastapi import APIRouter, Request

from app.core.ingress import client_ip
from app.modules.auth.schemas import (
    DevelopmentChallenge, OtpRequest, OtpVerification, VerificationResult,
)

router = APIRouter(prefix="/api/v1/auth/otp", tags=["OTP"])


@router.post("/request", status_code=202)
async def issue(data: OtpRequest, request: Request) -> DevelopmentChallenge:
    return await request.app.state.otp.issue(data.phone, client_ip(request))


@router.post("/verify")
async def verify(data: OtpVerification, request: Request) -> VerificationResult:
    return await request.app.state.otp.verify(data, client_ip(request))
