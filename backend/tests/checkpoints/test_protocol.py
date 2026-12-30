from concurrent.futures import ThreadPoolExecutor
from threading import Barrier
from datetime import timedelta
from uuid import uuid4

import pytest
from alembic import command
from alembic.config import Config
from fastapi import FastAPI
from nacl.signing import SigningKey
from sqlalchemy import text
from sqlalchemy.exc import IntegrityError

from fastapi.testclient import TestClient
from app.main import app, access_log, invalid_input, RequestValidationError, lifespan
from app.main import users_router, identities_router, devices_router
from app.modules.identities.service import statement as enrollment
from . import protocol as cp
from .durable import Durable

ORIGIN = "http://127.0.0.1:3000"
WEB = {"Origin": ORIGIN, "X-Relay-CSRF": "1"}
IDENTITY = "/api/v1/devices/current/identity"


def register(api, account):
    headers, _ = account("member_" + uuid4().hex[:12])
    headers.update(WEB)
    key = SigningKey.generate()
    candidate = api.get(IDENTITY, headers=headers).json()["identity"]
    c = api.post(IDENTITY + "/challenge", headers=headers, json={
        "identity": candidate, "public_key": bytes(key.verify_key).hex()}).json()
    fields = ("account", "device", "session", "identity", "public_key", "challenge_id", "nonce", "expires")
    sig = key.sign(enrollment(ORIGIN, *(c[k] for k in fields))).signature
    assert api.post(IDENTITY, headers=headers, json=dict(
        signature=sig.hex(), challenge_id=c["challenge_id"], nonce=c["nonce"])).status_code == 200
    return headers, key, c


class Client:
    def __init__(self, api, account):
        self.api = api
        self.headers, self.key, self.ids = register(api, account)
        self.state = str(uuid4())
        self.path = cp.PREFIX + "/" + self.state
        self.base = dict(state=self.state, commitment="01"*32, revision=0,
                         generation=self.get(cp.PREFIX + "/generation").json()["generation"])

    def get(self, url=None):
        return self.api.get(url or self.path, headers=self.headers)

    def signed(self, action, data):
        p = cp.Proof(**data, signature="00"*64)
        msg = cp.statement(ORIGIN, action, self.ids["account"], self.ids["device"], self.ids["identity"], p)
        return data | {"signature": self.key.sign(msg).signature.hex()}

    def post(self, action, data=None, expected=200):
        url = (cp.PREFIX if action == "initialize" else self.path) + "/" + action
        response = self.api.post(url, headers=self.headers, json=self.signed(action, data or self.base))
        assert response.status_code == expected
        return response.json()

    def reserve(self, kind="send"):
        data = self.base | dict(operation=str(uuid4()), kind=kind, input_hash="02"*32)
        return data | {"reservation": self.post("reserve", data)["reservation"]}

    def sql(self, *queries):
        async def run():
            async with self.api.app.state.sessions.begin() as db:
                for query in queries:
                    result = await db.execute(text(query), {"id": self.state})
                return result.scalar() if result.returns_rows else None
        return self.api.portal.call(run)


@pytest.fixture
def api():
    assert not any(path.startswith(cp.PREFIX) for path in app.openapi()["paths"])
    test_app = FastAPI(lifespan=lifespan)
    test_app.state.witness = Durable()
    test_app.include_router(cp.router)
    for router in (users_router, identities_router, devices_router):
        test_app.include_router(router)
    test_app.middleware("http")(access_log)
    test_app.add_exception_handler(RequestValidationError, invalid_input)
    with TestClient(test_app, client=("192.0.2.15", 443)) as http:
        yield http


@pytest.fixture
def client(api, account):
    c = Client(api, account)
    assert c.post("initialize")["status"] == "READY"
    return c


@pytest.mark.parametrize("kind", ["send", "receive", "commit-in", "commit-out"])
def test_lost_replies_and_receipts(client, kind):
    c = client
    op = c.reserve(kind)
    url = c.path + "/operations/" + op["operation"]
    assert c.get(url).json()["reservation"] == op["reservation"]
    assert c.post("authorize", op)["execute_once"]
    c.post("authorize", op, 409)
    c.post("cancel", op, 409)
    c.post("authorize", op | {"input_hash": "05"*32}, 409)
    for path in (c.path, url):
        result = c.get(path).json()
        assert result["status"] == "ARMED" and "execute_once" not in result
    # Only the saved, signed finalization may be resubmitted.
    final = op | {"successor": "03"*32}
    receipt = c.post("finalize", final)["receipt"]
    assert receipt == c.post("finalize", final)["receipt"] == c.get(url).json()["receipt"]
    assert receipt["revision"] == 1
    c.post("finalize", final | {"successor": "04"*32}, 409)
    c.post("reserve", c.base | dict(operation=str(uuid4()), kind=kind, input_hash="02"*32), 409)
    c.base.update(revision=1, commitment=final["successor"])
    c.reserve()
    assert c.post("finalize", final)["receipt"] == receipt
    with pytest.raises(IntegrityError):
        c.sql("DELETE FROM state_receipts WHERE state_id=:id")


def test_ownership_and_signed_context(client, account):
    c = client
    other = Client(c.api, account)
    assert other.get(c.path).status_code == 404
    data = c.base | dict(operation=str(uuid4()), kind="send", input_hash="02"*32)
    url = c.path + "/reserve"
    for body in (other.signed("reserve", data), c.signed("cancel", data),
                 c.signed("reserve", data) | {"commitment": "ff"*32}):
        assert c.api.post(url, headers=c.headers, json=body).status_code == 403
    assert c.api.post(url, headers=WEB, json=c.signed("reserve", data)).status_code == 401
    assert c.api.post(url, headers=c.headers | {"Origin": "https://other.invalid"},
                      json=c.signed("reserve", data)).status_code == 403
    assert c.get().json()["status"] == "READY"


def test_competing_reservations_and_authorizations(client):
    c = client
    def race(action, data):
        def call(body):
            return c.api.post(c.path + "/" + action, headers=c.headers, json=c.signed(action, body))
        with ThreadPoolExecutor(2) as pool:
            results = list(pool.map(call, data))
        assert sorted(r.status_code for r in results) == [200, 409]
        return next(r.json() for r in results if r.status_code == 200)

    inputs = [c.base | dict(operation=str(uuid4()), kind="send", input_hash="02"*32) for _ in range(2)]
    winner = race("reserve", inputs)
    op = next(i for i in inputs if i["operation"] == winner["operation"])
    op = op | {"reservation": winner["reservation"]}
    assert race("authorize", [op, op])["execute_once"]
    race("finalize", [op | {"successor": h*32} for h in ("03", "04")])
    assert c.get().json()["revision"] == 1


def test_expiry_and_stuck_state(client, monkeypatch):
    c = client
    op = c.reserve()
    later = cp.utcnow() + timedelta(hours=1)
    monkeypatch.setattr(cp, "utcnow", lambda: later)
    c.post("authorize", op, 409)
    assert c.post("cancel", op)["operation_status"] == "ABANDONED"
    c.post("authorize", op, 409)
    # End the simulated API clock skew before asking the independent clock
    # for another 120-second window. An hour-long reservation must fail.
    c.post("reserve", c.base | dict(operation=str(uuid4()), kind="receive", input_hash="02"*32), 503)
    monkeypatch.undo()
    new = c.reserve("receive")
    c.post("authorize", new)
    later += timedelta(days=7)
    monkeypatch.setattr(cp, "utcnow", lambda: later)
    c.post("cancel", new, 409)
    assert c.post("reject", new)["status"] == "BLOCKED"
    c.post("authorize", new, 409)
    assert c.post("retire")["status"] == "RETIRED"
    c.post("initialize", expected=409)
    c.post("finalize", new | {"successor": "03"*32}, 409)


def test_cancel_competes_with_authorize(client):
    c = client
    op = c.reserve("commit-out")
    barrier = Barrier(2, timeout=10)

    def submit(action):
        body = c.signed(action, op)
        barrier.wait()
        return c.api.post(c.path + "/" + action, headers=c.headers, json=body)

    with ThreadPoolExecutor(2) as pool:
        cancel, authorize = pool.map(submit, ["cancel", "authorize"])
    assert sorted([cancel.status_code, authorize.status_code]) == [200, 409]
    armed = authorize.status_code == 200
    assert authorize.json().get("execute_once", False) is armed
    assert c.get().json()["status"] == ("ARMED" if armed else "READY")
    c.post("authorize", op, 409)
    c.post("cancel", op, 409)


def test_delayed_grant_after_replacement(client):
    c = client
    old = c.reserve("commit-out")
    delayed = c.signed("authorize", old)
    c.post("cancel", old)
    replacement = c.reserve("commit-out")
    assert old["revision"] == replacement["revision"]
    assert old["reservation"] != replacement["reservation"]
    response = c.api.post(c.path + "/authorize", headers=c.headers, json=delayed)
    assert response.status_code == 409 and "execute_once" not in response.json()
    assert c.get().json()["reservation"] == replacement["reservation"]
    assert c.post("authorize", replacement)["execute_once"]
    c.post("authorize", replacement, 409)


def test_interrupted_finalization_freezes_stale_mirror(client, monkeypatch):
    c = client
    op = c.reserve()
    c.post("authorize", op)
    witness = c.api.app.state.witness
    advance = witness.advance

    def interrupt(*args):
        advance(*args)
        raise cp.HTTPException(503, "Mirror commit lost")

    monkeypatch.setattr(witness, "advance", interrupt)
    saved = op | {"successor": "03"*32}
    c.post("finalize", saved, 503)
    monkeypatch.setattr(witness, "advance", advance)
    assert c.sql("SELECT status FROM state_checkpoints WHERE id=:id") == "ARMED"
    assert c.get().status_code == 503
    c.post("finalize", saved, 503)
    c.post("authorize", op, 503)


def test_revocation_blocks_finalization(client):
    c = client
    op = c.reserve()
    c.post("authorize", op)
    assert c.api.delete("/api/v1/devices/" + c.ids["device"], headers=c.headers).status_code == 204
    c.post("finalize", op | {"successor": "03"*32}, 401)
    assert c.sql("SELECT status FROM state_checkpoints WHERE id=:id") == "ARMED"


def test_older_database_snapshot_at_same_revision(client):
    c = client
    op = c.reserve()
    c.sql("CREATE TABLE saved_fence AS SELECT * FROM continuity_metadata WHERE state_id=:id")
    c.post("authorize", op)
    # Simulate restoring the pre-authorization rows, including the old fence.
    c.sql("UPDATE state_checkpoints SET status='RESERVED' WHERE id=:id",
          "UPDATE state_operations SET status='RESERVED' WHERE state_id=:id",
          """UPDATE continuity_metadata m SET sequence=s.sequence, token=s.token
             FROM saved_fence s WHERE s.state_id=m.state_id AND m.state_id=:id""", "DROP TABLE saved_fence")
    assert c.get().status_code == 503
    c.post("authorize", op, 503)
    c.post("cancel", op, 503)


def test_outage_and_commit_gap(client, monkeypatch):
    c = client
    witness = c.api.app.state.witness
    op = c.reserve()
    witness.available = False
    c.post("authorize", op, 503)
    assert c.get().status_code == 503
    witness.available = True
    advance = witness.advance
    def lost_commit(*args):
        advance(*args)
        raise cp.HTTPException(503, "Injected commit loss")
    monkeypatch.setattr(witness, "advance", lost_commit)
    c.post("authorize", op, 503)
    assert c.sql("SELECT status FROM state_checkpoints WHERE id=:id") == "RESERVED"
    c.post("authorize", op, 503)


def test_redis_unavailable_and_no_private_payload(client, monkeypatch, caplog):
    c = client
    async def unavailable(*args, **kwargs):
        raise AssertionError("Checkpoint must not depend on Redis")
    monkeypatch.setattr(c.api.app.state.redis, "execute_command", unavailable)
    canary = "SensitiveCheckpointCanary"
    bad = c.signed("retire", c.base) | {"plaintext": canary}
    response = c.api.post(c.path + "/retire", headers=c.headers, json=bad)
    assert response.status_code == 422 and canary not in response.text and canary not in caplog.text
    op = c.reserve()
    c.post("authorize", op)
    c.post("authorize", op, 409)
    c.post("finalize", op | {"successor": "03"*32})
    assert c.sql("SELECT count(*) FROM state_receipts WHERE state_id=:id") == 1
    assert c.ids["public_key"] not in caplog.text and "signature" not in caplog.text


def test_upgrade_from_0006_preserves_enrolled_device(api, account):
    config = Config("alembic.ini")
    command.downgrade(config, "0006")
    try:
        headers, _, ids = register(api, account)
        before = api.get(IDENTITY, headers=headers).json()
        assert before["status"] == "registered" and before["identity"] == ids["identity"]
    finally:
        command.upgrade(config, "head")
    assert api.get(IDENTITY, headers=headers).json() == before
    command.check(config)


def test_missing_witness_and_deleted_database_lineage(client):
    c = client
    witness = c.api.app.state.witness
    c.api.app.state.witness = Durable()
    c.api.app.state.witness.generation = uuid4()
    assert c.get().status_code == 503
    c.api.app.state.witness = witness
    c.sql("DELETE FROM continuity_metadata WHERE state_id=:id",
          "DELETE FROM state_checkpoints WHERE id=:id")
    c.post("initialize", expected=503)


def test_retired_armed_lineage_is_terminal(client):
    c = client
    op = c.reserve("commit-in")
    c.post("authorize", op)
    assert c.post("retire")["status"] == "RETIRED"
    c.post("authorize", op, 409)
    c.post("cancel", op, 409)
    c.post("finalize", op | {"successor": "04"*32}, 409)
    c.post("initialize", expected=409)


def test_retirement_requires_new_lineage(client):
    c = client
    old = c.reserve()
    c.post("authorize", old)
    c.post("retire")
    c.post("initialize", expected=409)
    c.base = dict(c.base, state=str(uuid4()), commitment="09"*32)
    c.path = cp.PREFIX + "/" + c.base["state"]
    assert c.post("initialize")["status"] == "READY"
    c.post("authorize", old, 409)
    assert c.post("authorize", c.reserve())["execute_once"]


def test_restored_operation_cannot_reuse_abandoned_intent(client):
    c = client
    old = c.reserve()
    c.post("cancel", old)
    # Model an incomplete mirror restore retaining the current fence.
    c.sql("DELETE FROM state_operations WHERE state_id=:id")
    old.pop("reservation")
    c.post("reserve", old, 503)
    assert c.get().json()["status"] == "READY"
