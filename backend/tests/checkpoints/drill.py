"""Runner-only controls. No socket operation can provision, freeze or promote."""
import json
import time
from pathlib import Path
from uuid import UUID, uuid4

from fastapi import HTTPException
from .durable import call, require

STATE = str(UUID(int=1))
REFERENCE = Path("/drill/acknowledged.json")


def denied(**request):
    try:
        call(**request)
    except HTTPException as exc:
        assert exc.status_code == 503
        return
    raise AssertionError("Uncertain continuity was accepted")


async def resume_known_leader(db, reference):
    # Test-only operator decision for the one seeded lineage. Never executed
    # at service startup or from a client request.
    async with db.transaction():
        ns = await db.fetchrow("SELECT * FROM namespace FOR UPDATE")
        row = await db.fetchrow("SELECT * FROM evidence WHERE lineage=$1 ORDER BY seq DESC LIMIT 1",
                                UUID(STATE))
        if not ns or not ns["frozen"] or not row or not reference:
            return False
        if reference != dict(generation=str(ns["generation"]), state=STATE, seq=row["seq"],
                             token=str(row["token"]), expected=json.loads(row["snapshot"])):
            return False
        await db.execute("UPDATE namespace SET frozen=false")
        return True


async def rehearse(db, mode):
    generation = call()
    base = dict(generation=generation, state=STATE)
    if mode == "seed":
        ready = dict(identity=str(uuid4()), state=STATE, status="READY", revision=0, commitment="01"*32)
        reserved = dict(ready, status="RESERVED", reservation=str(uuid4()), operation=str(uuid4()),
                        kind="send", input_hash="02"*32, expires_at=time.time()+120)
        token = call(**base, seq=0, token=None, action="initialize", snapshot=ready)
        token = call(**base, seq=1, token=token, action="reserve", snapshot=reserved)
        armed = dict(reserved, status="ARMED")
        token = call(**base, seq=2, token=token, action="authorize", snapshot=armed)
        with REFERENCE.open("x") as file:
            json.dump(dict(base, seq=3, token=token, expected=armed), file)
        return
    require(mode == "verify")
    rows = await db.fetch("SELECT * FROM evidence WHERE lineage=$1 ORDER BY seq", UUID(STATE))
    assert [r["seq"] for r in rows] == [1, 2, 3]
    armed = json.loads(rows[-1]["snapshot"])
    assert armed["status"] == "ARMED"
    current = json.loads(REFERENCE.read_text())
    assert current == dict(base, seq=3, token=str(rows[-1]["token"]), expected=armed)
    assert call(**current)
    denied(**base, seq=2, token=str(rows[1]["token"]), action="authorize", snapshot=armed)
    denied(**(current | dict(generation=str(uuid4()))))
    # Simulate an operator fencing a known joint restore or refusing a stale standby.
    # No promotion while the replica lacks the latest acknowledged evidence.
    await db.execute("UPDATE namespace SET frozen=true")
    denied(**current)
    denied(**base, seq=3, token=current["token"], action="retire", snapshot=dict(armed, status="RETIRED"))
    # Roll back the synthetic leader to the exact pre-grant snapshot while
    # fenced. Even a matching stale client cannot use it.
    await db.execute("DELETE FROM evidence WHERE lineage=$1 AND seq=3", UUID(STATE))
    assert not await resume_known_leader(db, None)
    assert not await resume_known_leader(db, current)
    denied(**base, seq=2, token=str(rows[1]["token"]), action="authorize", snapshot=armed)
    await db.execute("DELETE FROM namespace")
    denied()
    denied(**current)
    assert await db.fetchval("SELECT count(*) FROM namespace") == 0
    await db.execute("INSERT INTO namespace VALUES(true,$1,true)", UUID(generation))
    await db.execute("INSERT INTO evidence VALUES ($1,3,$2,$3)", UUID(STATE),
                     rows[-1]["token"], rows[-1]["snapshot"])
    assert await resume_known_leader(db, current)
    assert call(**current)
    print("Durable authority recreation, stale grant, incident freeze and missing generation passed")
