from uuid import uuid4

from redis.asyncio import Redis
from redis.asyncio.retry import Retry
from redis.backoff import NoBackoff

from app.main import app

DEVICES = "/api/v1/devices"
SESSIONS = "/api/v1/sessions"
ME = "/api/v1/users/me"
SEARCH = "/api/v1/users/search?q=abc"
WEB = {"Origin": "http://127.0.0.1:3000", "X-Relay-CSRF": "1"}


def test_missing_invalid_and_revoked_credentials(api, account):
    auth, grant = account("auth_test")
    target = str(uuid4())
    assert api.delete(SESSIONS + "/" + str(grant.public.session_id), headers=auth).status_code == 204
    for headers in ({}, {"Authorization": "Bearer invalid"}, auth):
        for method, path, body in [
            ("GET", ME, None), ("PATCH", ME, {"display_name": "Changed"}),
            ("GET", SEARCH, None), ("GET", "/api/v1/users/" + target, None),
            ("GET", DEVICES, None), ("PATCH", DEVICES + "/" + target, {"device_name": "Test"}),
            ("DELETE", DEVICES + "/" + target, None),
        ]:
            assert api.request(method, path, json=body, headers=headers).status_code == 401


def test_redis_outage_keeps_security_actions_available(api, account, monkeypatch):
    owner, current = account("outage_user")
    phone = api.get(ME, headers=owner).json()["phone_number"]
    remote, _ = account(phone=phone)
    third, grant = account(phone=phone)
    device = next(d for d in api.get(DEVICES, headers=remote).json() if d["current"])

    # A real connection failure, isolated from every other test's Redis instance.
    offline = Redis(host="127.0.0.1", port=1, socket_connect_timeout=0.1, retry=Retry(NoBackoff(), 0))
    monkeypatch.setattr(app.state, "redis", offline)
    monkeypatch.setattr(app.state.limits, "redis", offline)
    monkeypatch.setattr(app.state.otp, "redis", offline)
    try:
        assert api.get("/health/ready").json()["redis"] is False
        assert api.get(SEARCH, headers=owner).status_code == 503
        assert api.get("/api/v1/users/" + str(uuid4()), headers=owner).status_code == 503
        assert api.get(DEVICES, headers=owner).status_code == 200
        assert api.delete(DEVICES + "/" + device["id"], headers=owner).status_code == 204
        assert api.get(ME, headers=remote).status_code == 401
        assert api.delete(SESSIONS + "/" + str(grant.public.session_id), headers=owner).status_code == 204
        assert api.get(ME, headers=third).status_code == 401
        cookie = {"Cookie": "relay_refresh=" + current.refresh}
        assert api.post("/api/v1/auth/logout", headers=WEB | cookie).status_code == 204
        assert api.get(ME, headers=owner).status_code == 401
    finally:
        api.portal.call(offline.aclose)
