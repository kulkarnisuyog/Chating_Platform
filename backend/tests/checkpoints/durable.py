"""Private synthetic authority. The socket is mounted only in the two test API containers."""
import asyncio
import json
import os
import socket
import sys
from uuid import UUID, uuid4

import asyncpg
from fastapi import HTTPException

SOCKET = "/continuity/authority.sock"
SCHEMA = """
CREATE TABLE namespace (singleton boolean PRIMARY KEY CHECK(singleton),
    generation uuid NOT NULL, frozen boolean NOT NULL DEFAULT false);
CREATE TABLE evidence (lineage uuid, seq bigint CHECK(seq > 0), token uuid UNIQUE NOT NULL,
    snapshot jsonb NOT NULL, PRIMARY KEY(lineage, seq));
CREATE UNIQUE INDEX one_intent ON evidence ((snapshot->>'operation'))
    WHERE snapshot->>'status'='RESERVED';
CREATE UNIQUE INDEX one_challenge ON evidence ((snapshot->>'reservation'))
    WHERE snapshot->>'status'='RESERVED';
CREATE TABLE admissions (parent uuid PRIMARY KEY, lineage uuid NOT NULL,
    challenge uuid NOT NULL, sealed boolean NOT NULL, successor text);
"""


def require(condition):
    if not condition:
        raise HTTPException(503, "Continuity mismatch")


def call(**body):
    try:
        with socket.socket(socket.AF_UNIX) as sock:
            sock.settimeout(4)
            sock.connect(SOCKET)
            sock.sendall(json.dumps(body).encode() + b"\n")
            with sock.makefile("rb") as stream:
                answer = json.loads(stream.readline(65536))
    except (OSError, ValueError):
        raise HTTPException(503, "Continuity unavailable") from None
    require(answer.get("ok"))
    return answer["result"]


class Durable:
    available = True

    def __init__(self):
        self.generation = UUID(call())

    def request(self, state, fence, **fields):
        require(self.available and (not fence or fence.generation == self.generation))
        return call(generation=str(self.generation), state=str(state),
                    seq=fence.sequence if fence else 0, token=str(fence.token) if fence else None,
                    **fields)

    def check(self, state, fence, snapshot):
        self.request(state, fence, expected=snapshot)

    def advance(self, state, old, snapshot, action, parent=None):
        token = self.request(state, old, snapshot=snapshot, action=action, parent=parent)
        return self.generation, old.sequence + 1 if old else 1, UUID(token)


async def admission(db, parent, state, action, before, after):
    # A synthetic opaque group-parent ID is supplied only by private ordering fixtures.
    row = await db.fetchrow("SELECT * FROM admissions WHERE parent=$1 FOR UPDATE", parent)
    if action == "reserve":
        require(not row)
        await db.execute("INSERT INTO admissions VALUES ($1,$2,$3,false,NULL)",
                         parent, state, UUID(after["reservation"]))
        return
    require(row and row["lineage"] == state and str(row["challenge"]) == before["reservation"])
    if action in ("cancel", "retire") and not row["sealed"]:
        await db.execute("DELETE FROM admissions WHERE parent=$1", parent)
    elif action == "authorize":
        require(not row["sealed"])
        await db.execute("UPDATE admissions SET sealed=true WHERE parent=$1", parent)
    elif action == "finalize":
        require(row["sealed"] and row["successor"] is None)
        await db.execute("UPDATE admissions SET successor=$2 WHERE parent=$1", parent, after["commitment"])
    else:
        require(action == "retire" and row["sealed"])


async def apply(db, request):
    # One serialized test namespace also covers absent rows and concurrent initialization.
    ns = await db.fetchrow("SELECT * FROM namespace FOR UPDATE")
    require(ns and not ns["frozen"] and not await db.fetchval("SELECT pg_is_in_recovery()"))
    generation = str(ns["generation"])
    if not request:
        return generation
    require(request["generation"] == generation)
    state = UUID(request["state"])
    row = await db.fetchrow("SELECT * FROM evidence WHERE lineage=$1 ORDER BY seq DESC LIMIT 1", state)
    require(request["seq"] == (row["seq"] if row else 0))
    require(request["token"] == (str(row["token"]) if row else None))
    before = json.loads(row["snapshot"]) if row else None
    if "expected" in request:
        require(before == request["expected"])
        if "ordered_parent" in request:
            ordered = await db.fetchrow("SELECT * FROM admissions WHERE parent=$1",
                                        UUID(request["ordered_parent"]))
            require(ordered and ordered["sealed"] and ordered["lineage"] == state
                    and before["status"] == "READY" and before.get("receipt")
                    and ordered["successor"] == before["receipt"]["commitment"])
        return True

    action, after = request["action"], request["snapshot"]
    require(after["state"] == str(state))
    if not before:
        require(action == "initialize" and after["status"] == "READY" and after["revision"] == 0)
    else:
        require(before["identity"] == after["identity"] and before["status"] != "RETIRED")
        if action == "retire":
            require(after["status"] == "RETIRED")
        else:
            phases = {"reserve": ("READY", "RESERVED"), "cancel": ("RESERVED", "READY"),
                      "authorize": ("RESERVED", "ARMED"), "reject": ("ARMED", "BLOCKED"),
                      "finalize": ("ARMED", "READY")}
            require(phases[action] == (before["status"], after["status"]))
        require(after["revision"] == before["revision"] + int(action == "finalize"))
        require((before["commitment"] != after["commitment"]) == (action == "finalize"))
        if action in ("reserve", "authorize"):
            now = await db.fetchval("SELECT extract(epoch FROM clock_timestamp())::float8")
        if action == "reserve":
            require(0 < after["expires_at"] - now <= 120)
        if action == "authorize":
            require(before["expires_at"] > now)
            for field in ("operation", "reservation", "kind", "input_hash", "expires_at"):
                require(before[field] == after[field])
        if action == "reject":
            require(before["kind"] in ("receive", "commit-in"))
        if action == "finalize":
            receipt = after["receipt"]
            require(receipt["operation"] == before["operation"] and receipt["commitment"] == after["commitment"]
                    and receipt["revision"] == after["revision"])
    parent = request.get("parent")
    if before and before.get("parent"):
        require(before["parent"] == parent)
    if parent:
        require((after if action == "reserve" else before)["kind"] == "commit-out")
        await admission(db, UUID(parent), state, action, before, after)
        if action in ("reserve", "authorize"):
            after["parent"] = parent
    token = uuid4()
    await db.execute("INSERT INTO evidence VALUES ($1,$2,$3,$4)", state, request["seq"] + 1,
                     token, json.dumps(after))
    return str(token)


async def handle(reader, writer):
    try:
        async with asyncio.timeout(4):
            request = json.loads(await reader.readline())
            async with pool.acquire() as db, db.transaction():
                result = await apply(db, request)
            answer = dict(ok=True, result=result)
    except Exception:
        # Fail closed without logging request material or database secrets.
        answer = dict(ok=False)
    writer.write(json.dumps(answer).encode() + b"\n")
    await writer.drain()
    writer.close()


async def main(mode):
    global pool
    settings = dict(host="authority-db", user="authority", database="authority",
                    password=os.environ["AUTHORITY_PASSWORD"], timeout=3, command_timeout=3)
    db = await asyncpg.connect(**settings)
    try:
        if mode == "provision":
            async with db.transaction():
                await db.execute(SCHEMA)
                await db.execute("INSERT INTO namespace VALUES(true,$1,false)", uuid4())
            return
        if mode == "serve":
            async with db.transaction():
                await apply(db, {})
            pool = await asyncpg.create_pool(**settings, min_size=1, max_size=6)
            async with await asyncio.start_unix_server(handle, SOCKET) as server:
                await server.serve_forever()
        else:
            from .drill import rehearse
            await rehearse(db, mode)
    finally:
        await db.close()


if __name__ == "__main__":
    if sys.argv[1] == "health":
        UUID(call())
    else:
        asyncio.run(main(sys.argv[1]))
