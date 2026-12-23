import pytest
from fastapi import HTTPException

from app.modules.auth.repository import Repository
from app.modules.auth.sessions import SessionService

WEB = {"Origin": "http://127.0.0.1:3000", "X-Relay-CSRF": "1"}
URL = "/api/v1/auth/refresh"


@pytest.mark.parametrize("failure", [HTTPException(429, headers={"Retry-After": "7"}), OSError()])
def test_pre_rotation_refusal_keeps_cookie(api, account, monkeypatch, failure):
    _, grant = account()
    headers = {**WEB, "Cookie": "relay_refresh=" + grant.refresh}

    async def refuse(*args):
        raise failure

    with monkeypatch.context() as patch:
        patch.setattr(Repository, "lock_token_owner", refuse)
        result = api.post(URL, headers=headers)
    assert result.status_code == (429 if isinstance(failure, HTTPException) else 503)
    assert result.headers["X-Auth-Outcome"] == "unchanged"
    if result.status_code == 429:
        assert result.headers["Retry-After"] == "7"
    assert "set-cookie" not in result.headers
    assert api.post(URL, headers=headers).status_code == 200


def test_failure_after_commit_is_never_marked_safe(api, account, monkeypatch):
    _, grant = account()
    headers = {**WEB, "Cookie": "relay_refresh=" + grant.refresh}
    rotate = SessionService.refresh

    async def lost(self, raw):
        await rotate(self, raw)
        raise HTTPException(503)

    with monkeypatch.context() as patch:
        patch.setattr(SessionService, "refresh", lost)
        result = api.post(URL, headers=headers)
    assert result.status_code == 503
    assert "X-Auth-Outcome" not in result.headers
    assert api.post(URL, headers=headers).status_code == 401
