from dataclasses import dataclass, field
from datetime import datetime, timedelta
import hashlib
import secrets
from uuid import UUID, uuid4

from fastapi import HTTPException
import jwt

from app.core.config import Settings
from app.modules.auth.schemas import AccessResponse

ISSUER = "relay"
AUDIENCE = "relay-api"
REQUIRED = ["iss", "aud", "sub", "sid", "did", "iat", "exp", "jti"]


@dataclass(frozen=True)
class Identity:
    user_id: UUID
    session_id: UUID
    device_id: UUID


@dataclass(frozen=True)
class Grant:
    public: AccessResponse
    refresh: str = field(repr=False)
    max_age: int


def unauthorized():
    return HTTPException(401, "Sign in again", headers={"WWW-Authenticate": "Bearer"})


def digest(raw: str) -> bytes:
    return hashlib.sha256(raw.encode()).digest()


def new_refresh() -> str:
    return secrets.token_urlsafe(32)


def sign_access(settings: Settings, identity: Identity, now: datetime, deadline: datetime):
    expiry = min(now + timedelta(minutes=settings.access_token_minutes), deadline)
    claims = {
        "iss": ISSUER, "aud": AUDIENCE, "sub": str(identity.user_id),
        "sid": str(identity.session_id), "did": str(identity.device_id),
        "iat": now, "exp": expiry, "jti": str(uuid4()),
    }
    encoded = jwt.encode(claims, settings.jwt_signing_secret.get_secret_value(), algorithm="HS256")
    return encoded, int((expiry - now).total_seconds())


def read_access(settings: Settings, token: str) -> Identity:
    try:
        claims = jwt.decode(
            token, settings.jwt_signing_secret.get_secret_value(), algorithms=["HS256"],
            issuer=ISSUER, audience=AUDIENCE, options={"require": REQUIRED, "strict_aud": True},
        )
        return Identity(UUID(claims["sub"]), UUID(claims["sid"]), UUID(claims["did"]))
    except (jwt.InvalidTokenError, ValueError, TypeError, AttributeError):
        raise unauthorized() from None
