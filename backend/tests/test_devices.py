from concurrent.futures import ThreadPoolExecutor
from threading import Barrier

DEVICES = "/api/v1/devices"
ME = "/api/v1/users/me"
WEB = {"Origin": "http://127.0.0.1:3000", "X-Relay-CSRF": "1"}


def current(api, headers):
    return next(d for d in api.get(DEVICES, headers=headers).json() if d["current"])


def refresh(api, grant):
    return api.post("/api/v1/auth/refresh", headers=WEB | {"Cookie": "relay_refresh=" + grant.refresh})


def test_ownership_rename_and_device_replacement(api, account):
    owner, _ = account()
    phone = api.get(ME, headers=owner).json()["phone_number"]
    other, old = account(phone=phone)
    stranger, _ = account()
    device = current(api, other)
    assert set(device) == {"id", "device_name", "platform", "created_at", "last_seen_at",
                           "current", "has_active_session"}
    assert device["has_active_session"]
    assert len(api.get(DEVICES, headers=owner).json()) == 2
    assert len(api.get(DEVICES, headers=stranger).json()) == 1
    path = DEVICES + "/" + device["id"]
    assert api.patch(path, headers=stranger, json={"device_name": "X"}).status_code == 404
    assert api.delete(path, headers=stranger).status_code == 404
    for change in [{"device_name": "x" * 101}, {"device_name": "\u200b"}, {"device_name": "A\u202e"},
                   {"device_name": "X", "platform": "ios"}]:
        assert api.patch(path, headers=owner, json=change).status_code == 422
    assert api.patch(path, headers=owner, json={"device_name": " Office "}).status_code == 200
    assert current(api, other)["device_name"] == "Office"
    assert api.delete(path, headers=owner).status_code == 204
    assert api.delete(path, headers=owner).status_code == 404
    assert api.patch(path, headers=owner, json={"device_name": "X"}).status_code == 404
    assert api.get(ME, headers=other).status_code == refresh(api, old).status_code == 401
    assert len(api.get(DEVICES, headers=owner).json()) == 1
    new, replacement = account(phone=phone, installation=old.public.installation_id)
    assert replacement.public.installation_id != old.public.installation_id
    assert current(api, new)["id"] != device["id"]


def test_session_logout_keeps_registered_device(api, account):
    auth, _ = account()
    phone = api.get(ME, headers=auth).json()["phone_number"]
    other, grant = account(phone=phone)
    device = current(api, other)
    path = "/api/v1/sessions/" + str(grant.public.session_id)
    assert api.delete(path, headers=auth).status_code == 204
    listed = api.get(DEVICES, headers=auth).json()
    assert any(d["id"] == device["id"] and not d["has_active_session"] for d in listed)


def test_device_revoke_races_refresh(api, account):
    owner, _ = account()
    phone = api.get(ME, headers=owner).json()["phone_number"]
    other, grant = account(phone=phone)
    path = DEVICES + "/" + current(api, other)["id"]
    barrier = Barrier(2, timeout=10)

    def race(revoke):
        barrier.wait()
        return api.delete(path, headers=owner) if revoke else refresh(api, grant)

    with ThreadPoolExecutor(2) as pool:
        revoked, rotated = pool.map(race, [True, False])
    assert revoked.status_code == 204 and rotated.status_code in (200, 401)
    assert api.get(ME, headers=other).status_code == 401
    if rotated.status_code == 200:
        access = {"Authorization": "Bearer " + rotated.json()["access_token"]}
        assert api.get(ME, headers=access).status_code == 401
        assert api.post("/api/v1/auth/refresh", headers=WEB).status_code == 401
    assert refresh(api, grant).status_code == 401
    assert api.get(ME, headers=owner).status_code == 200


def test_edit_limits_do_not_block_revocation(api, account):
    auth, _ = account("rate_owner")
    path = DEVICES + "/" + current(api, auth)["id"]
    # The first profile write was onboarding.
    for available, endpoint, change in [(10, path, {"device_name": "Local"}),
                                        (9, ME, {"display_name": "Local"})]:
        for _ in range(available):
            assert api.patch(endpoint, headers=auth, json=change).status_code == 200
        assert api.patch(endpoint, headers=auth, json=change).status_code == 429
    assert api.delete(path, headers=auth).status_code == 204
    assert api.get(ME, headers=auth).status_code == 401
