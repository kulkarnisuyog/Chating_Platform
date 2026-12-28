from datetime import datetime
from uuid import UUID, uuid4

import phonenumbers
from pydantic import BaseModel, ConfigDict, Field, field_validator


class OtpRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")
    phone: str = Field(min_length=3, max_length=40, pattern=r"^\+[0-9 ().-]+$", repr=False)

    @field_validator("phone")
    @classmethod
    def normalize(cls, value: str) -> str:
        try:
            number = phonenumbers.parse(value, None)
        except phonenumbers.NumberParseException:
            raise ValueError("Invalid international phone number") from None
        if not phonenumbers.is_valid_number(number):
            raise ValueError("Invalid international phone number")
        return phonenumbers.format_number(number, phonenumbers.PhoneNumberFormat.E164)


class OtpVerification(OtpRequest):
    installation_id: UUID = Field(default_factory=uuid4)
    challenge_id: UUID
    code: str = Field(pattern=r"^[0-9]{6}$", repr=False)


class DevelopmentChallenge(BaseModel):
    challenge_id: UUID
    expires_in: int
    resend_after: int
    development_otp: str = Field(repr=False)


class AccessResponse(BaseModel):
    account_id: UUID
    device_id: UUID
    access_token: str = Field(repr=False)
    token_type: str = "Bearer"
    expires_in: int
    session_id: UUID
    installation_id: UUID
    onboarding_required: bool


class SessionInfo(BaseModel):
    id: UUID
    device_id: UUID
    device_name: str
    platform: str
    created_at: datetime
    last_used_at: datetime
    expires_at: datetime
    current: bool
