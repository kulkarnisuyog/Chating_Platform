from typing import Literal
from urllib.parse import urlsplit

from pydantic import Field, SecretStr, model_validator
from pydantic_settings import BaseSettings, SettingsConfigDict
from sqlalchemy import URL


class Settings(BaseSettings):
    model_config = SettingsConfigDict(hide_input_in_errors=True)
    postgres_password: SecretStr = Field(min_length=1)
    postgres_host: str = "localhost"
    postgres_port: int = 5432
    redis_host: str = "localhost"
    app_env: Literal["development", "production"]
    web_origin: str = "http://127.0.0.1:3000"
    otp_provider: Literal["mock", "disabled"] = "disabled"
    jwt_signing_secret: SecretStr = Field(min_length=32)
    otp_secret: SecretStr = Field(min_length=32)
    access_token_minutes: int = Field(default=10, gt=0, le=60)
    refresh_idle_days: int = Field(default=30, gt=0)
    session_max_days: int = Field(default=90, gt=0)
    otp_ttl_seconds: int = Field(default=300, gt=0, le=600)
    otp_resend_seconds: int = Field(default=60, gt=0)
    otp_max_attempts: int = Field(default=5, gt=0)
    otp_phone_requests: int = Field(default=3, gt=0)
    otp_phone_daily: int = Field(default=10, gt=0)
    otp_ip_requests: int = Field(default=10, gt=0)
    otp_phone_failures: int = Field(default=10, gt=0)
    otp_ip_failures: int = Field(default=30, gt=0)
    search_per_minute: int = Field(default=30, gt=0)
    search_per_day: int = Field(default=300, gt=0)
    lookup_per_minute: int = Field(default=60, gt=0)
    lookup_per_day: int = Field(default=600, gt=0)
    profile_edits_per_15m: int = Field(default=10, gt=0)
    device_renames_per_15m: int = Field(default=10, gt=0)
    identity_challenges_per_10m: int = Field(default=5, gt=0)
    identity_challenges_per_hour: int = Field(default=20, gt=0)
    identity_attempts_per_10m: int = Field(default=5, gt=0)
    identity_challenge_seconds: int = Field(default=120, gt=0, le=300)
    log_level: Literal["DEBUG", "INFO", "WARNING", "ERROR", "CRITICAL"] = "INFO"

    @model_validator(mode="after")
    def validate_auth(self):
        if self.otp_provider == "mock" and self.app_env != "development":
            raise ValueError("Mock OTP requires explicit development mode")
        origin = urlsplit(self.web_origin)
        if (origin.scheme not in {"https", "http"} or not origin.hostname
                or origin.username is not None or self.web_origin != f"{origin.scheme}://{origin.netloc}"
                or (self.app_env == "production" and origin.scheme != "https")):
            raise ValueError("WEB_ORIGIN must be an exact origin with HTTPS in production")
        if len({s.get_secret_value() for s in (
            self.postgres_password, self.jwt_signing_secret, self.otp_secret
        )}) != 3:
            raise ValueError("Database and authentication secrets must be independent")
        if self.refresh_idle_days > self.session_max_days:
            raise ValueError("Refresh idle lifetime exceeds session lifetime")
        return self

    @property
    def database_url(self) -> URL:
        return URL.create(
            "postgresql+asyncpg", username="relay", database="relay",
            password=self.postgres_password.get_secret_value(),
            host=self.postgres_host, port=self.postgres_port,
        )
