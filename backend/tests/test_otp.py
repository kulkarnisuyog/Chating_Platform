import time
from concurrent.futures import ThreadPoolExecutor
from threading import Barrier
from unittest.mock import AsyncMock
from uuid import uuid4

import pytest
from fastapi import HTTPException, Request
from fastapi.testclient import TestClient
from redis.exceptions import ConnectionError

from app.core.ingress import client_ip
from app.main import app
from app.modules.auth.providers.mock import MockOtpProvider

ISSUE = "/api/v1/auth/otp/request"
VERIFY = "/api/v1/auth/otp/verify"
PHONE = "+12025550123"
PEER = ("192.0.2.25", 12345)
WEB = {"Origin": "http://127.0.0.1:3000", "X-Relay-CSRF": "1"}


@pytest.fixture
def client(monkeypatch):
    # Separate HMAC namespaces let every test use the same fictional numbers.
    monkeypatch.setenv("OTP_SECRET", uuid4().hex)
    with TestClient(app, client=PEER, headers=WEB) as http:
        yield http


def issue(client, phone=PHONE):
    return client.post(ISSUE, json={"phone": phone})


def payload(client):
    response = issue(client)
    assert response.status_code == 202
    data = response.json()
    return {"phone": PHONE, "challenge_id": data["challenge_id"], "code": data["development_otp"]}


def wrong(data):
    return dict(data, code="000001" if data["code"] == "000000" else "000000")


def burst(count, operation):
    barrier = Barrier(count, timeout=10)

    def run(_):
        barrier.wait()
        return operation().status_code

    with ThreadPoolExecutor(count) as pool:
        return list(pool.map(run, range(count)))


def key(suffix):
    return "otp:phone:" + app.state.otp._digest("phone:" + PHONE) + ":" + suffix


def expire_cooldown(client):
    client.portal.call(app.state.redis.expire, key("cooldown"), 0)


@pytest.mark.parametrize("phone", ["123", "+99912345", "+1202", "+12025550123 ext. 9", None, 123456])
def test_invalid_phone_is_not_reflected(client, phone):
    response = issue(client, phone)
    assert response.status_code == 422
    assert response.json() == {"detail": "Invalid request"}


def test_issue_verify_credentials(client):
    response = issue(client, "+1 (202) 555-0123")
    assert response.status_code == 202
    assert response.headers["cache-control"] == "no-store"
    challenge = response.json()
    assert len(challenge["development_otp"]) == 6
    assert challenge["expires_in"] == 300
    assert issue(client).status_code == 429
    data = dict(phone=PHONE, code=challenge["development_otp"], challenge_id=challenge["challenge_id"])
    assert client.post(VERIFY, json=dict(data, code="1")).status_code == 422
    verified = client.post(VERIFY, json=data)
    assert verified.json()["access_token"]
    assert "HttpOnly" in verified.headers["set-cookie"]
    assert verified.headers["cache-control"] == "no-store"
    assert client.post(VERIFY, json=data).status_code == 401


def test_concurrent_requests_and_single_use(client):
    statuses = burst(12, lambda: issue(client))
    assert statuses.count(202) == 1 and statuses.count(429) == 11
    expire_cooldown(client)
    data = payload(client)
    statuses = burst(12, lambda: client.post(VERIFY, json=data))
    assert statuses.count(200) == 1 and statuses.count(401) == 11


def test_attempts_are_atomic_and_survive_resend(client):
    data = payload(client)
    assert burst(8, lambda: client.post(VERIFY, json=wrong(data))) == [401] * 8
    assert client.portal.call(app.state.redis.zcard, key("fail")) == 5
    assert client.post(VERIFY, json=data).status_code == 401
    expire_cooldown(client)
    second = payload(client)
    statuses = burst(5, lambda: client.post(VERIFY, json=wrong(second)))
    assert statuses.count(401) == 4 and statuses.count(429) == 1
    assert client.post(VERIFY, json=second).status_code == 429
    assert int(issue(client).headers["retry-after"]) >= 899


def test_expiry_and_replacement(client):
    old = payload(client)
    expire_cooldown(client)
    new = payload(client)
    assert client.post(VERIFY, json=old).status_code == 401
    assert client.portal.call(app.state.redis.ttl, key("challenge")) in range(295, 301)
    client.portal.call(app.state.redis.pexpire, key("challenge"), 1)
    time.sleep(0.02)
    assert client.post(VERIFY, json=new).status_code == 401


def test_request_limits(client):
    for _ in range(3):
        assert issue(client).status_code == 202
        expire_cooldown(client)
    limited = issue(client)
    assert limited.status_code == 429 and 890 <= int(limited.headers["retry-after"]) <= 900
    for _ in range(7):
        client.portal.call(app.state.redis.expire, key("requests"), 0)
        assert issue(client).status_code == 202
        expire_cooldown(client)
    assert int(issue(client).headers["retry-after"]) > 86000


def test_spoofed_headers_cannot_reset_ip_limit(client):
    for n in range(11):
        response = client.post(ISSUE, json={"phone": f"+120255501{n:02d}"},
                               headers={"X-Forwarded-For": f"192.0.2.{n}"})
        assert response.status_code == (202 if n < 10 else 429)


def test_concurrent_ip_failures(client):
    data = payload(client)
    app.state.otp.settings.otp_ip_failures = 3
    statuses = burst(10, lambda: client.post(VERIFY, json=wrong(data)))
    assert statuses.count(401) == 2 and statuses.count(429) == 8
    assert issue(client, "+12025550124").status_code == 429


def test_redis_failure_fails_closed(client, monkeypatch):
    data = payload(client)
    monkeypatch.setattr(app.state.redis, "eval", AsyncMock(side_effect=ConnectionError()))
    assert client.post(VERIFY, json=data).status_code == 503
    assert issue(client).status_code == 503


def test_no_mock_outside_development(monkeypatch):
    monkeypatch.setenv("APP_ENV", "production")
    monkeypatch.setenv("WEB_ORIGIN", "https://relay.test")
    monkeypatch.setenv("OTP_PROVIDER", "disabled")
    with TestClient(app, client=PEER, headers=WEB) as http:
        response = issue(http)
        assert response.status_code == 503 and "development_otp" not in response.text
        with pytest.raises(ValueError):
            MockOtpProvider(app.state.otp.settings)


def test_sensitive_values_excluded(monkeypatch, capsys):
    monkeypatch.setenv("OTP_SECRET", uuid4().hex)
    monkeypatch.setattr(MockOtpProvider, 'generate', lambda self: '074631')
    with TestClient(app, client=PEER, headers=WEB) as http:
        data = payload(http)
        stored = http.portal.call(app.state.redis.hgetall, key("challenge"))
        assert set(stored) == {b"id", b"digest", b"attempts"}
        assert len(stored[b"digest"]) == 64
        assert http.post(VERIFY, json=data).status_code == 200
        assert http.post(VERIFY, json=data).status_code == 401
    output = capsys.readouterr()
    logs = output.out + output.err
    assert "event=request" in logs
    assert PHONE not in logs and "development_otp" not in logs
    assert data["code"] not in logs


def test_ingress_trust_boundary():
    def request(peer, values):
        return Request({"type": "http", "client": peer,
                        "headers": [(b"x-forwarded-for", v) for v in values]})
    assert client_ip(request(PEER, [b"192.0.2.2"])) == PEER[0]
    assert client_ip(request(None, [b"2001:db8::1"])) == "2001:db8::1"
    for values in ([], [b"bad"], [b"::1", b"::2"], [b"127.0.0.1, 127.0.0.2"]):
        with pytest.raises(HTTPException):
            client_ip(request(None, values))
