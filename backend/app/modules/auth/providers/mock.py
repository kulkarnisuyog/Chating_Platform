import secrets
from uuid import UUID

from app.core.config import Settings
from app.modules.auth.schemas import DevelopmentChallenge


class MockOtpProvider:
    def __init__(self, settings: Settings):
        if settings.app_env != "development" or settings.otp_provider != "mock":
            raise ValueError("Mock OTP requires explicit development mode")
        self.settings = settings

    def generate(self) -> str:
        return f"{secrets.randbelow(1_000_000):06d}"

    def deliver(self, challenge_id: UUID, code: str) -> DevelopmentChallenge:
        return DevelopmentChallenge(
            challenge_id=challenge_id,
            expires_in=self.settings.otp_ttl_seconds,
            resend_after=self.settings.otp_resend_seconds,
            development_otp=code,
        )
