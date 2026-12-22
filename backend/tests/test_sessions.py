import asyncio
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timedelta, timezone
from threading import Barrier
from uuid import UUID, uuid4

import jwt
import pytest
from fastapi.testclient import TestClient
from sqlalchemy import select, update

from app.db.models import Device, RefreshToken, Session, User
from app.main import app
from app.modules.auth.tokens import digest

ORIGIN = "http://127.0.0.1:3000"
WEB = {"Origin": ORIGIN, "X-Relay-CSRF": "1"}
OTP = "/api/v1/auth/otp/"
REFRESH = "/api/v1/auth/refresh"
SESSIONS = "/api/v1/sessions"
COOKIE = "relay_refresh"


@pytest.fixture
def client(monkeypatch):
    monkeypatch.setenv("OTP_SECRET", uuid4().hex)
    with TestClient(app, base_url=ORIGIN, client=("192.0.2.7", 443)) as http:
        yield http


def challenge(client, phone):
    response = client.post(OTP + "request", json={"phone": phone})
    assert response.status_code == 202
    data = response.json()
    return {"phone": phone, "challenge_id": data["challenge_id"], "code": data["development_otp"]}


def credentials(result):
    assert result.status_code == 200
    assert "refresh_token" not in result.json()
    assert result.headers["cache-control"] == "no-store"
    return {"Authorization": "Bearer " + result.json()["access_token"]}, result.cookies[COOKIE]


def login(client, phone):
    return credentials(client.post(OTP + "verify", json=challenge(client, phone), headers=WEB))


def cookie(raw):
    return {**WEB, "Cookie": f"{COOKIE}={raw}"}


def rotate(client, raw):
    return client.post(REFRESH, headers=cookie(raw))


def listed(client, auth):
    return client.get(SESSIONS, headers=auth)


def test_login_requires_server_proof_and_origin(client):
    data = challenge(client, "+12025550130")
    for headers in ({}, {"Origin": ORIGIN}, {**WEB, "Origin": "https://evil.test"},
                    {**WEB, "Origin": "null"}, {**WEB, "X-Relay-CSRF": "0"}):
        assert client.post(OTP + "verify", headers=headers, json=data).status_code == 403
    for values in ({"verified": True}, {"user_id": str(uuid4())}):
        assert client.post(OTP + "verify", headers=WEB, json=data | values).status_code == 422
    wrong = data | {"phone": "+12025550131"}
    rejected = client.post(OTP + "verify", json=wrong, headers=WEB)
    assert rejected.status_code == 401 and "set-cookie" not in rejected.headers
    result = client.post(OTP + "verify", json=data, headers=WEB)
    access, raw = credentials(result)
    assert result.json()["onboarding_required"]
    assert result.json()["expires_in"] == 600
    header = result.headers["set-cookie"].lower()
    assert "httponly" in header and "samesite=strict" in header and "domain=" not in header
    assert raw not in result.text
    assert listed(client, access).json()[0]["current"]
    assert client.post(OTP + "verify", json=data, headers=WEB).status_code == 401
    assert listed(client, {}).status_code == 401


def test_cookie_csrf_and_logout(client):
    access, raw = login(client, "+12025550132")
    for path in (REFRESH, "/api/v1/auth/logout", "/api/v1/auth/logout-all"):
        for headers in ({}, {"Origin": ORIGIN}, {**WEB, "Origin": "https://evil.test"}):
            assert client.post(path, headers=headers | access).status_code == 403
    assert rotate(client, "invalid").status_code == 401
    assert listed(client, access).status_code == 200
    result = client.post("/api/v1/auth/logout", headers=WEB)
    assert result.status_code == 204 and "Max-Age=0" in result.headers["set-cookie"]
    assert listed(client, access).status_code == 401
    assert rotate(client, raw).status_code == 401


def test_rotation_hashes_replay_and_lost_response(client):
    access, first = login(client, "+12025550133")
    second_access, second = credentials(rotate(client, first))
    third_access, third = credentials(rotate(client, second))
    assert len({first, second, third}) == 3

    async def check_chain():
        async with app.state.sessions() as db:
            rows = (await db.scalars(select(RefreshToken).where(
                RefreshToken.token_hash.in_([digest(x) for x in (first, second, third)])
            ))).all()
            by_hash = {row.token_hash: row for row in rows}
            assert len(by_hash) == 3
            assert by_hash[digest(first)].replaced_by_id == by_hash[digest(second)].id
            assert by_hash[digest(second)].replaced_by_id == by_hash[digest(third)].id
            assert by_hash[digest(third)].used_at is None

    client.portal.call(check_chain)
    assert rotate(client, first).status_code == 401
    for auth in (access, second_access, third_access):
        assert listed(client, auth).status_code == 401
    assert rotate(client, third).status_code == 401

    # Simulate a committed rotation whose response never reached the browser.
    old_access, old = login(client, "+12025550134")
    assert rotate(client, old).status_code == 200
    client.cookies.clear()
    assert rotate(client, old).status_code == 401
    assert listed(client, old_access).status_code == 401


def test_concurrent_refresh_revokes_winner(client):
    access, raw = login(client, "+12025550135")
    barrier = Barrier(2, timeout=10)

    def request(_):
        barrier.wait()
        return rotate(client, raw)

    with ThreadPoolExecutor(2) as pool:
        results = list(pool.map(request, range(2)))
    assert sorted(r.status_code for r in results) == [200, 401]
    winner, replacement = credentials(next(r for r in results if r.status_code == 200))
    assert listed(client, access).status_code == listed(client, winner).status_code == 401
    assert rotate(client, replacement).status_code == 401


def test_concurrent_first_login_and_device_replacement(client):
    phone = "+12025550136"
    installation = uuid4()

    async def exercise():
        # Exercise the post-verification transaction with independent connections.
        grants = await asyncio.gather(*(app.state.auth._start(phone, installation) for _ in range(4)))
        async with app.state.sessions() as db:
            user = (await db.scalars(select(User).where(User.phone_number == phone))).one()
            device = (await db.scalars(select(Device).where(Device.user_id == user.id))).one()
            active = (await db.scalars(select(Session).where(
                Session.device_id == device.id, Session.revoked_at.is_(None)
            ))).one()
            assert active.id in {g.public.session_id for g in grants}
            device.revoked_at = datetime.now(timezone.utc)
            await db.commit()
        replacement = await app.state.auth._start(phone, installation)
        assert replacement.public.installation_id != installation
        return grants

    grants = client.portal.call(exercise)
    for grant in grants:
        assert rotate(client, grant.refresh).status_code == 401


def test_owner_scoping_remote_logout_and_other_devices(client):
    phone = "+12025550137"
    one, raw_one = login(client, phone)
    key = "otp:phone:" + app.state.otp._digest("phone:" + phone) + ":cooldown"
    client.portal.call(app.state.redis.expire, key, 0)
    two, raw_two = login(client, phone)
    stranger, _ = login(client, "+12025550138")
    sessions = listed(client, two).json()
    assert len(sessions) == 2 and sum(s["current"] for s in sessions) == 1
    target = next(s["id"] for s in sessions if not s["current"])
    assert client.delete(f"{SESSIONS}/{target}", headers=stranger).status_code == 404
    assert listed(client, one).status_code == 200
    assert rotate(client, raw_one).status_code == 200
    assert rotate(client, raw_one).status_code == 401
    assert listed(client, two).status_code == 200
    client.portal.call(app.state.redis.expire, key, 0)
    three, raw_three = login(client, phone)
    target = next(s["id"] for s in listed(client, two).json() if not s["current"])
    assert client.delete(f"{SESSIONS}/{target}", headers=two).status_code == 204
    assert listed(client, three).status_code == rotate(client, raw_three).status_code == 401
    assert client.post("/api/v1/auth/logout-all", headers=two | cookie(raw_two)).status_code == 204
    assert listed(client, two).status_code == rotate(client, raw_two).status_code == 401
    assert listed(client, stranger).status_code == 200


def test_revoke_others(client):
    phone = "+12025550139"
    one, raw_one = login(client, phone)
    key = "otp:phone:" + app.state.otp._digest("phone:" + phone) + ":cooldown"
    client.portal.call(app.state.redis.expire, key, 0)
    two, _ = login(client, phone)
    assert client.post(SESSIONS + "/revoke-others", headers=two).status_code == 204
    assert listed(client, one).status_code == rotate(client, raw_one).status_code == 401
    assert len(listed(client, two).json()) == 1


def test_jwt_validation_and_expiry(client):
    auth, raw = login(client, "+12025550140")
    encoded = auth["Authorization"].split()[1]
    secret = app.state.auth.settings.jwt_signing_secret.get_secret_value()
    claims = jwt.decode(encoded, secret, algorithms=["HS256"], audience="relay-api")
    for change in ({"exp": 1}, {"aud": "other"}, {"iss": "other"}, {"did": str(uuid4())},
                   {"sid": str(uuid4())}, {"sub": str(uuid4())}):
        bad = jwt.encode(claims | change, secret, algorithm="HS256")
        assert listed(client, {"Authorization": "Bearer " + bad}).status_code == 401
    assert listed(client, {"Authorization": "Bearer " + encoded + "x"}).status_code == 401

    async def expire():
        async with app.state.sessions.begin() as db:
            await db.execute(update(Session).where(Session.id == UUID(claims["sid"])).values(
                expires_at=datetime.now(timezone.utc) - timedelta(seconds=1)
            ))
    client.portal.call(expire)
    assert listed(client, auth).status_code == rotate(client, raw).status_code == 401


def test_production_cannot_issue_mock_or_consume_development_challenge(monkeypatch):
    phone = "+12025550141"
    with TestClient(app, client=("192.0.2.9", 1)) as dev:
        data = challenge(dev, phone)
    origin = "https://relay.test"
    monkeypatch.setenv("APP_ENV", "production")
    monkeypatch.setenv("OTP_PROVIDER", "disabled")
    monkeypatch.setenv("WEB_ORIGIN", origin)
    with TestClient(app, base_url=origin, client=("192.0.2.9", 1)) as prod:
        headers = WEB | {"Origin": origin}
        for endpoint, body in (("request", {"phone": phone}), ("verify", data)):
            r = prod.post(OTP + endpoint, json=body, headers=headers)
            assert r.status_code == 503 and "development_otp" not in r.text
            assert data["code"] not in r.text and "set-cookie" not in r.headers
        logout = prod.post("/api/v1/auth/logout", headers=headers)
        header = logout.headers["set-cookie"].lower()
        assert "__host-relay_refresh" in header and "secure" in header and "httponly" in header


def test_idle_timeout_and_disabled_account(client):
    access, raw = login(client, "+12025550142")
    another, other_raw = login(client, "+12025550143")

    async def invalidate():
        async with app.state.sessions.begin() as db:
            family = await db.scalar(select(RefreshToken.session_id).where(
                RefreshToken.token_hash == digest(raw)
            ))
            await db.execute(update(Session).where(Session.id == family).values(
                last_used_at=datetime.now(timezone.utc) - timedelta(days=31)
            ))
            await db.execute(update(User).where(User.phone_number == "+12025550143").values(
                is_active=False
            ))
    client.portal.call(invalidate)
    for auth, value in [(access, raw), (another, other_raw)]:
        assert listed(client, auth).status_code == rotate(client, value).status_code == 401


def test_refresh_and_access_are_not_logged(monkeypatch, capsys):
    monkeypatch.setenv("OTP_SECRET", uuid4().hex)
    with TestClient(app, base_url=ORIGIN, client=("192.0.2.11", 443)) as http:
        access, raw = login(http, "+12025550144")
        assert listed(http, access).status_code == 200
        new_access, new_raw = credentials(rotate(http, raw))
        assert rotate(http, raw).status_code == 401
    captured = capsys.readouterr()
    logs = captured.out + captured.err
    assert "event=request" in logs
    for secret in [raw, new_raw, access["Authorization"][7:], new_access["Authorization"][7:]]:
        assert secret not in logs
