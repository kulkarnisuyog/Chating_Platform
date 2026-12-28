from contextlib import asynccontextmanager, contextmanager
from dataclasses import dataclass
from datetime import datetime, timedelta, timezone
from typing import Literal
from uuid import UUID, uuid4

from fastapi import HTTPException
from sqlalchemy.exc import DBAPIError, TimeoutError as PoolTimeout
from sqlalchemy.ext.asyncio import async_sessionmaker

from app.core.config import Settings
from app.db.models import Device, RefreshToken, Session, User
from app.modules.auth.repository import Repository
from app.modules.auth.schemas import AccessResponse, OtpVerification, SessionInfo
from app.modules.auth.service import OtpService
from app.modules.auth.tokens import (
    Grant, Identity, digest, new_refresh, read_access, sign_access, unauthorized,
)


def utcnow():
    return datetime.now(timezone.utc)


@contextmanager
def before_cookie_change():
    """Only wrap preconditions. Never mark errors from token writes or commit."""
    marker = {"X-Auth-Outcome": "unchanged"}
    try:
        yield
    except HTTPException as exc:
        if exc.status_code in (429, 503):
            exc.headers = {**(exc.headers or {}), **marker}
        raise
    except (OSError, DBAPIError, PoolTimeout):
        raise HTTPException(503, "Authentication temporarily unavailable", headers=marker) from None


@dataclass
class Account:
    user: User
    identity: Identity
    repo: Repository
    rows: list[tuple[Session, Device]]
    active: list[tuple[Session, Device]]


class SessionService:
    def __init__(self, settings: Settings, factory: async_sessionmaker, otp: OtpService):
        self.settings = settings
        self.factory = factory
        self.otp = otp
        self.idle = timedelta(days=settings.refresh_idle_days)

    async def login(self, data: OtpVerification, ip: str) -> Grant:
        # Redis consumes the proof first. A database failure requires a new OTP.
        with before_cookie_change():
            await self.otp.verify(data, ip)
        return await self._start(data.phone, data.installation_id)

    async def _start(self, phone: str, installation_id: UUID) -> Grant:
        async with self.factory.begin() as db:
            repo = Repository(db)
            user = await repo.lock_account(phone, utcnow())
            if not user.is_active:
                raise unauthorized()
            now = utcnow()
            user.phone_verified_at = now
            device = await repo.installation(user.id, installation_id)
            if device is None or device.revoked_at:
                device = Device(
                    user_id=user.id, installation_id=uuid4() if device else installation_id,
                    platform="web", device_name="Web browser",
                )
                await repo.save(device)
            else:
                rows = await repo.open_sessions(user.id)
                await repo.revoke([s.id for s, d in rows if d.id == device.id], "replaced", now)
            session = Session(
                device_id=device.id, created_at=now, last_used_at=now,
                expires_at=now + timedelta(days=self.settings.session_max_days),
            )
            await repo.save(session)
            return await self._grant(repo, user, device, session, now)

    async def _grant(self, repo, user: User, device: Device, session: Session,
                     now: datetime, previous: RefreshToken | None = None) -> Grant:
        expiry = min(session.expires_at, now + self.idle)
        raw = new_refresh()
        replacement = RefreshToken(session_id=session.id, token_hash=digest(raw), expires_at=expiry)
        if previous:
            previous.used_at = now
            await repo.save(previous)  # Release the partial unique index slot.
        await repo.save(replacement)
        if previous:
            previous.replaced_by_id = replacement.id
        session.last_used_at = device.last_seen_at = now
        identity = Identity(user.id, session.id, device.id)
        access, lifetime = sign_access(self.settings, identity, now, expiry)
        return Grant(AccessResponse(
            account_id=user.id, device_id=device.id,
            access_token=access, expires_in=lifetime, session_id=session.id,
            installation_id=device.installation_id, onboarding_required=user.username is None,
        ), raw, int((expiry - now).total_seconds()))

    def _active(self, session, device, now):
        return (not device.revoked_at and not session.revoked_at
                and now < min(session.expires_at, session.last_used_at + self.idle))

    async def refresh(self, raw: str) -> Grant:
        hashed = digest(raw)
        async with self.factory.begin() as db:
            repo = Repository(db)
            with before_cookie_change():
                user = await repo.lock_token_owner(hashed)
                if not user or not user.is_active:
                    raise unauthorized()
                now = utcnow()
                token = await repo.token(hashed)
                session = await db.get(Session, token.session_id)
                device = await db.get(Device, session.device_id)
            if token.used_at:
                await repo.revoke([session.id], "refresh_reuse", now)
            elif (not token.revoked_at and token.expires_at > now
                  and self._active(session, device, now)):
                return await self._grant(repo, user, device, session, now, token)
        # Raising inside the transaction would roll back replay revocation.
        raise unauthorized()

    async def logout(self, raw: str):
        hashed = digest(raw)
        async with self.factory.begin() as db:
            repo = Repository(db)
            if await repo.lock_token_owner(hashed):
                token = await repo.token(hashed)
                await repo.revoke([token.session_id], "logout", utcnow())

    @asynccontextmanager
    async def authorized(self, access: str):
        """Check current database state and serialize mutations with login/refresh."""
        identity = read_access(self.settings, access)
        async with self.factory.begin() as db:
            repo = Repository(db)
            user = await repo.lock_user(identity.user_id)
            if not user or not user.is_active:
                raise unauthorized()
            rows = await repo.open_sessions(user.id)
            now = utcnow()
            active = [(s, d) for s, d in rows if self._active(s, d, now)]
            current = identity.session_id
            if not any(s.id == current and d.id == identity.device_id for s, d in active):
                raise unauthorized()
            yield Account(user, identity, repo, rows, active)

    async def manage(self, access: str, action: Literal["list", "all", "others", "one"],
                     target: UUID | None = None) -> list[SessionInfo]:
        async with self.authorized(access) as account:
            active = account.active
            current = account.identity.session_id
            if action == "list":
                return [SessionInfo(
                    id=s.id, device_id=d.id, device_name=d.device_name, platform=d.platform,
                    created_at=s.created_at, last_used_at=s.last_used_at,
                    expires_at=min(s.expires_at, s.last_used_at + self.idle), current=s.id == current,
                ) for s, d in active]
            if action == "one":
                if not any(s.id == target for s, _ in active):
                    raise HTTPException(404, "Session not found")
                ids = [target]
            else:
                ids = [s.id for s, _ in account.rows if action == "all" or s.id != current]
            await account.repo.revoke(ids, "user_revoked", utcnow())
            return []
