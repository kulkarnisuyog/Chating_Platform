from concurrent.futures import ThreadPoolExecutor
from datetime import timedelta
import json
from pathlib import Path
from uuid import uuid4

from nacl.signing import SigningKey, VerifyKey
from redis.exceptions import RedisError

from app.main import app
from app.modules.identities import service
from app.modules.identities.models import DeviceIdentity

URL = "/api/v1/devices/current/identity"
ORIGIN = "http://127.0.0.1:3000"
WEB = {"Origin": ORIGIN, "X-Relay-CSRF": "1"}


def start(api, headers, key, identity=None):
    current = api.get(URL, headers=headers)
    assert current.headers["cache-control"] == "no-store"
    data = dict(identity=identity or current.json()["identity"], public_key=bytes(key.verify_key).hex())
    return api.post(URL + "/challenge", headers=headers | WEB, json=data)


def proof(key, data):
    fields = ("account", "device", "session", "identity", "public_key", "challenge_id", "nonce", "expires")
    message = service.statement(ORIGIN, *(data[field] for field in fields))
    return dict(challenge_id=data["challenge_id"], nonce=data["nonce"], signature=key.sign(message).signature.hex())


def test_vectors():
    for vector in json.loads(Path(__file__).with_name("registration.json").read_text()):
        v = vector["input"]
        actual = service.statement(*v.values())
        assert actual.decode() == vector["statement"]
        VerifyKey(bytes.fromhex(v["public_key"])).verify(actual, bytes.fromhex(vector["signature"]))


def test_registration_and_retry(api, account):
    headers, grant = account("test_identity")
    phone = api.get("/api/v1/users/me", headers=headers).json()["phone_number"]
    other, _ = account(phone=phone)
    stranger, _ = account("stranger_identity")
    key = SigningKey.generate()
    data = start(api, headers, key).json()
    identity = data["identity"]
    assert data["status"] == "pending"
    assert data["device"] == str(grant.public.device_id)
    for h in (other, stranger):
        assert start(api, h, key, identity).status_code == 409
    assert start(api, headers, SigningKey.generate(), identity).status_code == 409
    retry = start(api, headers, key).json()
    assert retry["identity"] == identity and retry["nonce"] != data["nonce"]
    assert api.post(URL, headers=headers | WEB, json=proof(key, data)).status_code == 409
    assert api.post(URL, headers=other | WEB, json=proof(key, retry)).status_code == 409
    bad = proof(key, retry | {"device": str(uuid4())})
    assert api.post(URL, headers=headers | WEB, json=bad).status_code == 403
    valid = proof(key, retry)
    assert api.post(URL, headers=headers, json=valid).status_code == 403

    def complete(_):
        return api.post(URL, headers=headers | WEB, json=valid).status_code
    with ThreadPoolExecutor(2) as pool:
        assert sorted(pool.map(complete, range(2))) == [200, 409]
    result = api.get(URL, headers=headers).json()
    assert result["status"] == "registered" and result["identity"] == identity
    assert start(api, stranger, SigningKey.generate(), identity).status_code == 409
    assert start(api, other, key).status_code == 409
    assert start(api, headers, key).status_code == 409


def test_expiry_session_change_and_limits(api, account, monkeypatch):
    raw, _ = account()
    assert api.get(URL, headers=raw).status_code == 403
    headers, grant = account("expiry_identity")
    key = SigningKey.generate()
    old = start(api, headers, key).json()
    phone = api.get("/api/v1/users/me", headers=headers).json()["phone_number"]
    new, _ = account(phone=phone, installation=grant.public.installation_id)
    assert api.post(URL, headers=new | WEB, json=proof(key, old)).status_code == 409
    fresh = start(api, new, key).json()
    with monkeypatch.context() as patch:
        now = service.utcnow()
        patch.setattr(service, "utcnow", lambda: now + timedelta(minutes=5))
        assert api.post(URL, headers=new | WEB, json=proof(key, fresh)).status_code == 409
    for _ in range(3):
        assert start(api, new, key).status_code == 200
    assert start(api, new, key).status_code == 429
    assert api.post(URL, headers=new | WEB, json={"x": "x" * 4100}).status_code == 413
    assert api.get(URL, headers=headers).status_code == 401


def test_device_revocation_without_redis(api, account, monkeypatch):
    headers, grant = account("revocation_test")
    key = SigningKey.generate()
    data = start(api, headers, key).json()
    assert api.post(URL, headers=headers | WEB, json=proof(key, data)).status_code == 200

    async def unavailable(*args):
        raise RedisError()
    monkeypatch.setattr(app.state.redis, "eval", unavailable)
    assert start(api, headers, key).status_code == 503
    assert api.delete("/api/v1/devices/" + data["device"], headers=headers).status_code == 204
    assert api.get(URL, headers=headers).status_code == 401

    async def revoked():
        async with app.state.sessions() as db:
            row = await db.get(DeviceIdentity, data["identity"])
            return row.revoked_at is not None
    assert api.portal.call(revoked)


def test_expired_session_keeps_binding_and_revocation_wins_registration_race(api, account, monkeypatch):
    from app.modules.auth import sessions

    headers, grant = account("expiry_lock")
    phone = api.get("/api/v1/users/me", headers=headers).json()["phone_number"]
    key = SigningKey.generate()
    data = start(api, headers, key).json()
    assert api.post(URL, headers=headers | WEB, json=proof(key, data)).status_code == 200
    with monkeypatch.context() as patch:
        later = sessions.utcnow() + timedelta(days=100)
        patch.setattr(sessions, "utcnow", lambda: later)
        assert api.get(URL, headers=headers).status_code == 401
    new, _ = account(phone=phone, installation=grant.public.installation_id)
    assert api.get(URL, headers=new).json()["identity"] == data["identity"]

    other, _ = account(phone=phone)
    another = SigningKey.generate()
    pending = start(api, other, another).json()
    with ThreadPoolExecutor(2) as pool:
        registration = pool.submit(api.post, URL, headers=other | WEB, json=proof(another, pending))
        removal = pool.submit(api.delete, "/api/v1/devices/" + pending["device"], headers=new)
        assert removal.result().status_code == 204
        assert registration.result().status_code in (200, 401)

    async def revoked():
        async with app.state.sessions() as db:
            row = await db.get(DeviceIdentity, pending["identity"])
            return row.revoked_at is not None
    assert api.portal.call(revoked)
