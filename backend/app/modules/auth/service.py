import hmac
from pathlib import Path
from uuid import UUID, uuid4

from fastapi import HTTPException
from redis.asyncio import Redis
from redis.exceptions import RedisError

from app.core.config import Settings
from app.core.logging import log
from app.modules.auth.providers.mock import MockOtpProvider
from app.modules.auth.schemas import DevelopmentChallenge, OtpVerification, VerificationResult

SCRIPT = Path(__file__).with_name("otp.lua").read_text(encoding="utf-8")


class OtpService:
    def __init__(self, settings: Settings, redis: Redis):
        self.settings = settings
        self.redis = redis
        self.provider = MockOtpProvider(settings) if settings.otp_provider == "mock" else None

    def _digest(self, value: str) -> str:
        secret = self.settings.otp_secret.get_secret_value().encode()
        return hmac.digest(secret, value.encode(), "sha256").hex()

    async def _transition(self, action: str, phone: str, ip: str, challenge: UUID, code: str):
        s = self.settings
        number = "otp:phone:" + self._digest("phone:" + phone)
        peer = "otp:ip:" + self._digest("ip:" + ip)
        keys = [
            number + ":challenge", number + ":cooldown", number + ":requests",
            number + ":daily", peer + ":requests", number + ":fail", peer + ":fail",
        ]
        digest = self._digest(f"code:{phone}:{challenge}:{code}")
        try:
            result = await self.redis.eval(
                SCRIPT, len(keys), *keys, action, str(challenge), digest, str(uuid4()),
                s.otp_ttl_seconds, s.otp_resend_seconds, s.otp_max_attempts,
                s.otp_phone_requests, s.otp_phone_daily, s.otp_ip_requests,
                s.otp_phone_failures, s.otp_ip_failures,
            )
        except (RedisError, TimeoutError):
            log.exception("redis_failed")
            raise HTTPException(503, "Verification temporarily unavailable") from None
        if result > 0:
            raise HTTPException(429, "Try again later", headers={"Retry-After": str(result)})
        if result != 0:
            raise HTTPException(401, "Invalid or expired code")

    async def issue(self, phone: str, ip: str) -> DevelopmentChallenge:
        if not self.provider:
            raise HTTPException(503, "Verification disabled")
        challenge = uuid4()
        code = self.provider.generate()
        await self._transition("issue", phone, ip, challenge, code)
        return self.provider.deliver(challenge, code)

    async def verify(self, data: OtpVerification, ip: str) -> VerificationResult:
        if not self.provider:
            raise HTTPException(503, "Verification disabled")
        await self._transition("verify", data.phone, ip, data.challenge_id, data.code)
        return VerificationResult(verified=True)
