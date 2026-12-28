"""All mutations run inside SessionService.authorized's account row lock."""
import hashlib
import hmac
import json
import secrets
from datetime import timedelta
from uuid import uuid4

from fastapi import HTTPException
from nacl.bindings import crypto_core_ed25519_is_valid_point
from nacl.exceptions import BadSignatureError
from nacl.signing import VerifyKey
from sqlalchemy import delete, select, update
from sqlalchemy.dialects.postgresql import insert

from app.modules.auth.sessions import utcnow
from app.modules.identities.models import Challenge, DeviceIdentity


def encoded(values):
    return json.dumps(values, separators=(",", ":"), ensure_ascii=False).encode()


def credential(user, device, identity):
    return encoded(["Frap-E device", 1, str(user), str(device), str(identity)])


def statement(origin, user, device, session, identity, public_key, challenge_id, nonce, expires):
    return encoded(["Frap-E device enrollment", 1, origin, str(user), str(device), str(session),
                    str(identity), "Ed25519", public_key, credential(user, device, identity).hex(),
                    str(challenge_id), nonce, expires])


async def retire_challenges(db, device, now):
    await db.execute(update(Challenge).where(
        Challenge.device_id == device, Challenge.consumed_at.is_(None)
    ).values(consumed_at=now))


async def revoke_binding(db, device, now):
    await retire_challenges(db, device, now)
    await db.execute(update(DeviceIdentity).where(
        DeviceIdentity.device_id == device, DeviceIdentity.revoked_at.is_(None)
    ).values(revoked_at=now, revocation_reason="device_revoked"))


async def binding(account):
    return await account.repo.db.scalar(select(DeviceIdentity).where(
        DeviceIdentity.device_id == account.identity.device_id, DeviceIdentity.revoked_at.is_(None)))


def describe(account, row):
    auth = account.identity
    return dict(account=auth.user_id, device=auth.device_id, session=auth.session_id,
                identity=row.id if row else uuid4(), public_key=row.public_key.hex() if row else None,
                status=("registered" if row.registered_at else "pending") if row else "new")


async def issue(account, data, lifetime):
    db, auth = account.repo.db, account.identity
    key = bytes.fromhex(data.public_key)
    if not crypto_core_ed25519_is_valid_point(key):
        raise HTTPException(422, "Invalid signing key")
    # A pending binding outlives the challenge and is never reassigned.
    await db.execute(insert(DeviceIdentity).values(
        id=data.identity, device_id=auth.device_id, public_key=key,
        credential=credential(auth.user_id, auth.device_id, data.identity),
        fingerprint=hashlib.sha256(key).digest(),
    ).on_conflict_do_nothing())
    row = await binding(account)
    if not row or row.id != data.identity or row.public_key != key or row.registered_at:
        raise HTTPException(409, "Identity conflict")
    now = utcnow()
    await retire_challenges(db, auth.device_id, now)
    await db.execute(delete(Challenge).where(Challenge.expires_at < now - timedelta(days=1)))
    nonce = secrets.token_bytes(32)
    challenge = Challenge(id=uuid4(), identity_id=row.id, device_id=auth.device_id,
                          session_id=auth.session_id, challenge_hash=hashlib.sha256(nonce).digest(),
                          expires_at=now + timedelta(seconds=lifetime))
    await account.repo.save(challenge)
    return dict(**describe(account, row), challenge_id=challenge.id, nonce=nonce.hex(),
                expires=int(challenge.expires_at.timestamp()))


async def register(account, proof, origin):
    auth = account.identity
    row = await binding(account)
    challenge = await account.repo.db.get(Challenge, proof.challenge_id)
    now = utcnow()
    if (not row or row.registered_at or not challenge or challenge.identity_id != row.id
            or challenge.device_id != auth.device_id or challenge.session_id != auth.session_id
            or challenge.consumed_at or int(challenge.expires_at.timestamp()) <= now.timestamp()
            or not hmac.compare_digest(challenge.challenge_hash, hashlib.sha256(bytes.fromhex(proof.nonce)).digest())):
        raise HTTPException(409, "Obtain a new challenge")
    message = statement(origin, auth.user_id, auth.device_id, auth.session_id, row.id,
                        row.public_key.hex(), challenge.id, proof.nonce, int(challenge.expires_at.timestamp()))
    try:
        VerifyKey(row.public_key).verify(message, bytes.fromhex(proof.signature))
    except BadSignatureError:
        raise HTTPException(403, "Invalid registration proof") from None
    challenge.consumed_at = row.registered_at = now
    return describe(account, row)
