from concurrent.futures import ThreadPoolExecutor
from uuid import UUID, uuid4

from sqlalchemy import update

from app.db.models import User
from app.main import app

USERS = "/api/v1/users/"
SEARCH = USERS + "search"


def test_visibility_and_privacy(api, account):
    viewer, _ = account("prefix_viewer")
    other, _ = account("prefix_other")
    incomplete, _ = account()
    inactive, _ = account("prefix_disabled")

    def uid(auth):
        return api.get(USERS + "me", headers=auth).json()["id"]

    hidden = [uid(inactive), uid(incomplete), str(uuid4())]

    async def disable():
        async with app.state.sessions.begin() as db:
            await db.execute(update(User).where(User.id == UUID(hidden[0])).values(is_active=False))
    api.portal.call(disable)
    for target in hidden:
        response = api.get(USERS + target, headers=viewer)
        assert response.status_code == 404 and response.json() == {"detail": "Profile not found"}
    assert api.get(USERS + "me", headers=inactive).status_code == 401
    visible = api.get(USERS + uid(other), headers=viewer)
    assert visible.json() == {"id": uid(other), "username": "prefix_other",
                              "display_name": "Example", "bio": "My bio"}
    assert visible.headers["cache-control"] == "no-store"
    page = api.get(SEARCH, params={"q": "@PreFIX"}, headers=viewer).json()
    assert page == {"items": [{"id": uid(other), "username": "prefix_other",
                               "display_name": "Example"}], "next_cursor": None}


def test_cursor_and_literal_prefix(api, account):
    viewer, _ = account("someone")
    names = ["abc_01", "abc_02", "abc_03"]
    for name in names + ["abcx04"]:
        account(name)
    args = {"q": "abc_", "limit": 2}
    first = api.get(SEARCH, headers=viewer, params=args).json()
    second = api.get(SEARCH, headers=viewer, params=args | {"cursor": first["next_cursor"]}).json()
    assert [i["username"] for i in first["items"] + second["items"]] == names
    assert second["next_cursor"] is None
    assert api.get(SEARCH, headers=viewer, params={"q": "nothing_here"}).json()["items"] == []
    for params in ({"q": "ab"}, {"q": "%ab"}, {"q": "+12025550123"}, {"q": "abc", "limit": 21},
                   {"q": "abc", "cursor": "other"}, {"q": "abc", "cursor": "%"}):
        assert api.get(SEARCH, headers=viewer, params=params).status_code == 422


def test_daily_limits_shared_across_devices(api, account):
    first, _ = account("shared_limit")
    me = api.get(USERS + "me", headers=first).json()
    second, _ = account(phone=me["phone_number"])
    other, _ = account("other_limit")
    for action, path in (("search", SEARCH + "?q=abc"), ("lookup", USERS + str(uuid4()))):
        app.state.limits.windows[action] = (60, 30, 86400, 2)
        expected = 200 if action == "search" else 404
        for auth in [first, second]:
            assert api.get(path, headers=auth).status_code == expected
        blocked = api.get(path, headers=first)
        assert blocked.status_code == 429 and int(blocked.headers["retry-after"]) > 86000
        assert api.get(path, headers=other).status_code == expected


def test_search_burst(api, account):
    auth, _ = account("burst_test")
    app.state.limits.windows["search"] = (60, 2, 86400, 10)
    with ThreadPoolExecutor(6) as pool:
        results = list(pool.map(lambda _: api.get(SEARCH + "?q=abc", headers=auth), range(6)))
    assert sorted(r.status_code for r in results) == [200, 200, 429, 429, 429, 429]
    assert all(0 < int(r.headers["retry-after"]) <= 60 for r in results if r.status_code == 429)
