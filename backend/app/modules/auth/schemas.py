from uuid import UUID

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
    challenge_id: UUID
    code: str = Field(pattern=r"^[0-9]{6}$", repr=False)


class DevelopmentChallenge(BaseModel):
    challenge_id: UUID
    expires_in: int
    resend_after: int
    development_otp: str = Field(repr=False)


class VerificationResult(BaseModel):
    verified: bool
