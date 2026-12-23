from concurrent.futures import ThreadPoolExecutor
from threading import Barrier
from uuid import UUID, uuid4

import pytest
from sqlalchemy import update
from sqlalchemy.exc import IntegrityError

from app.db.models import User
from app.main import app

ME = "/api/v1/users/me"


def test_onboarding_and_edit(api, account):
    auth, grant = account()
    initial = api.get(ME, headers=auth).json()
    assert initial["onboarding_required"] and initial["phone_number"].startswith("+")
    assert api.get("/api/v1/users/search?q=abc", headers=auth).status_code == 403
    assert api.get("/api/v1/users/" + str(uuid4()), headers=auth).status_code == 403
    for data in ({"username": "valid"}, {"display_name": "Example"}, {"bio": "Example"}, {}):
        assert api.patch(ME, json=data, headers=auth).status_code == 422
    response = api.patch(ME, headers=auth, json={"username": "Alice_42", "display_name": "  Alice  "})
    assert response.status_code == 200
    assert response.json()["username"] == "alice_42"
    assert not response.json()["onboarding_required"]
    assert response.json()["display_name"] == "Alice"
    assert api.patch(ME, headers=auth, json={"username": "other_name"}).status_code == 409
    changed = api.patch(ME, headers=auth, json={"display_name": "Ali", "bio": "Hello"})
    assert changed.json()["bio"] == "Hello"
    cleared = api.patch(ME, headers=auth, json={"bio": None})
    assert cleared.json()["bio"] is None and cleared.json()["username"] == "alice_42"
    refreshed = api.portal.call(app.state.auth.refresh, grant.refresh)
    assert not refreshed.public.onboarding_required


def test_profile_fields_are_restricted(api, account):
    # Exercise all invalid bodies without exhausting the independent edit quota.
    app.state.limits.windows["profile"] = (900, 20)
    auth, _ = account("locked_user")
    for data in (
        {"id": str(uuid4())}, {"is_active": False}, {"phone_number": "+12025550123"},
        {"phone_verified_at": "2025-01-01"}, {"username": None}, {"display_name": None},
        {"bio": "a" * 161}, {"display_name": "a" * 65}, {"bio": "hi\u202e"},
        {"username": "bad-name"}, {"username": "ab"}, {"username": "a" * 33},
    ):
        assert api.patch(ME, json=data, headers=auth).status_code == 422
    assert api.get(ME, headers=auth).json()["username"] == "locked_user"


@pytest.mark.parametrize("name", [
    "  ", "\u200d\u200c", "\u200b\ufeff", "\u3164", "\u2800", "\u034f\ufe0f",
    "\u0300", "abc\u202ddef", "abc\u202edef", "\u2066abc\u2069", "abc\x00",
])
def test_invisible_and_direction_controls(api, account, name):
    auth, _ = account()
    response = api.patch(ME, headers=auth, json={"username": "validname", "display_name": name})
    assert response.status_code == 422 and "validname" not in response.text


def test_preserve_join_controls(api, account):
    auth, _ = account("real_text")
    for name in ("می\u200cروم", "क्\u200dष", "👩\u200d💻"):
        assert api.patch(ME, headers=auth, json={"display_name": name}).json()["display_name"] == name
        assert api.get(ME, headers=auth).json()["display_name"] == name


@pytest.mark.parametrize("username", [
    "frape", "frap_e", "FrapE", "FRAP_E",
    "AdMiN", "SUPPORT", "relay", "relay_support", "S_t_a_f_f42", "moderator",
    "official", "helpdesk", "security", "system", "admin123", "real_admin",
])
def test_reserved_names(api, account, username):
    auth, _ = account()
    response = api.patch(ME, json={"username": username, "display_name": "A"}, headers=auth)
    assert response.status_code == 409
    assert api.get(ME, headers=auth).json()["onboarding_required"]


def test_concurrent_username_claims(api, account):
    owners = [account()[0], account()[0]]
    barrier = Barrier(2, timeout=10)

    def claim(i):
        barrier.wait()
        return api.patch(ME, headers=owners[i], json={
            "username": ["Unique_Claim", "unique_claim"][i], "display_name": "Name",
        }).status_code
    with ThreadPoolExecutor(2) as pool:
        assert sorted(pool.map(claim, [0, 1])) == [200, 409]
    profiles = [api.get(ME, headers=owner).json() for owner in owners]
    assert sum(p["username"] == "unique_claim" for p in profiles) == 1
    assert sum(p["onboarding_required"] for p in profiles) == 1


def test_database_username_lock(api, account):
    auth, _ = account("guarded_name")
    user_id = UUID(api.get(ME, headers=auth).json()["id"])

    async def rename(value):
        async with app.state.sessions.begin() as db:
            await db.execute(update(User).where(User.id == user_id).values(username=value))

    for value in ("altered", None):
        with pytest.raises(IntegrityError):
            api.portal.call(rename, value)
