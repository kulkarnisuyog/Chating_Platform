"""Synthetic checkpoint API. Only mounted by the isolated pytest fixture."""
from asyncio import to_thread
from datetime import timedelta
from typing import Annotated, Literal
from uuid import UUID, uuid4

from fastapi import APIRouter, Depends, HTTPException, Request
from nacl.exceptions import BadSignatureError
from nacl.signing import VerifyKey
from pydantic import BaseModel, ConfigDict, Field, UUID4
from sqlalchemy import select

from app.db.checkpoints import Checkpoint, Fence, Operation, Receipt
from app.modules.auth.dependencies import Current
from app.modules.auth.sessions import utcnow
from app.modules.auth.web import require_origin
from app.modules.identities.service import binding, encoded

PREFIX = "/api/v1/state-checkpoints"
router = APIRouter(prefix=PREFIX, tags=["Isolated checkpoints"])
Digest = Annotated[str, Field(pattern=r"^[a-f0-9]{64}$")]


class Proof(BaseModel):
    model_config = ConfigDict(extra="forbid")
    state: UUID4
    generation: UUID4
    revision: int = Field(strict=True, ge=0, lt=2**53 - 1)
    commitment: Digest
    operation: UUID4 | None = None
    reservation: UUID4 | None = None
    kind: Literal["send", "receive", "commit-in", "commit-out"] | None = None
    input_hash: Digest | None = None
    successor: Digest | None = None
    signature: str = Field(pattern=r"^[a-f0-9]{128}$")


def statement(origin, action, account, device, identity, p):
    return encoded(["Frap-E checkpoint", 1, origin, action, str(account), str(device),
                    str(identity), str(p.generation), str(p.state), p.revision, p.commitment,
                    str(p.operation) if p.operation else None,
                    str(p.reservation) if p.reservation else None, p.kind, p.input_hash,
                    p.revision + 1 if p.successor else None, p.successor])


def require(ok):
    if not ok:
        raise HTTPException(409, "Checkpoint conflict")


async def owner(account):
    row = await binding(account)
    if not row or not row.registered_at:
        raise HTTPException(403, "Registered identity required")
    return row


async def checked(db, witness, identity, state, *, initial=False):
    # The authenticated account row lock serializes all operations with device
    # revocation. The external CAS also fences competing database snapshots.
    head = await db.get(Checkpoint, state, with_for_update=True)
    if head and head.identity_id != identity.id:
        raise HTTPException(404, "Unknown state")
    fence = await db.get(Fence, state)
    await to_thread(witness.check, state, fence, await snapshot(db, head))
    if bool(head) != bool(fence):
        raise HTTPException(503, "Incomplete checkpoint")
    if not head and not initial:
        raise HTTPException(404, "Unknown state")
    return head, fence


def describe(head, op=None, receipt=None):
    result = dict(state=head.id, revision=head.revision, commitment=head.commitment.hex(),
                  status=head.status)
    if op:
        result.update(operation=op.id, operation_status=op.status, reservation=op.reservation,
                      expires_at=op.expires_at, kind=op.kind, input_hash=op.input_hash.hex())
    if receipt:
        result["receipt"] = dict(operation=receipt.operation_id, revision=receipt.revision,
                                 commitment=receipt.commitment.hex(), signature=receipt.signature.hex())
    return result


@router.get("/generation")
async def generation(request: Request, account: Current):
    await owner(account)
    witness = request.app.state.witness
    if not witness.available:
        raise HTTPException(503, "Continuity unavailable")
    return {"generation": witness.generation}


@router.get("/{state}")
@router.get("/{state}/operations/{operation}")
async def status(state: UUID, request: Request, account: Current, operation: UUID | None = None):
    db = account.repo.db
    head, _ = await checked(db, request.app.state.witness, await owner(account), state)
    if operation:
        op = await db.get(Operation, operation)
        if not op or op.state_id != state:
            raise HTTPException(404, "Unknown operation")
        return describe(head, op, await db.get(Receipt, op.id))
    return describe(head, await outstanding(db, state))


async def outstanding(db, state):
    return await db.scalar(select(Operation).where(
        Operation.state_id == state, Operation.status.in_(["RESERVED", "ARMED", "BLOCKED"])))


async def snapshot(db, head):
    if not head:
        return None
    last = await db.scalar(select(Receipt).where(
        Receipt.state_id == head.id, Receipt.revision == head.revision))
    view = describe(head, await outstanding(db, head.id), last)
    view["identity"] = str(head.identity_id)
    for field in ("state", "operation", "reservation"):
        if field in view:
            view[field] = str(view[field])
    if last:
        view["receipt"]["operation"] = str(last.operation_id)
    if "expires_at" in view:
        view["expires_at"] = view["expires_at"].timestamp()
    return view


async def mutate(action, p, request, account):
    identity = await owner(account)
    db = account.repo.db
    witness = request.app.state.witness
    require(p.generation == witness.generation)
    msg = statement(request.app.state.auth.settings.web_origin, action, account.user.id,
                    identity.device_id, identity.id, p)
    signature = bytes.fromhex(p.signature)
    try:
        VerifyKey(identity.public_key).verify(msg, signature)
    except BadSignatureError:
        raise HTTPException(403, "Invalid checkpoint signature") from None

    initial = action == "initialize"
    head, fence = await checked(db, witness, identity, p.state, initial=initial)
    parent = bytes.fromhex(p.commitment)
    op = receipt = None
    if initial or action == "retire":
        require(not any((p.operation, p.kind, p.reservation, p.input_hash, p.successor)))
    else:
        require(p.operation and p.kind and p.input_hash)
        require(bool(p.reservation) == (action != "reserve"))
        require(bool(p.successor) == (action == "finalize"))
        op = await db.get(Operation, p.operation)
        if op:
            require(op.state_id == p.state and op.parent == p.revision and op.commitment == parent
                    and op.kind == p.kind and op.input_hash.hex() == p.input_hash)
            if action == "reserve":
                require(op.status == "RESERVED")
                return describe(head, op)
            require(op.reservation == p.reservation)
            if action == "finalize" and op.status == "FINALIZED":
                receipt = await db.get(Receipt, op.id)
                require(receipt and receipt.signature == signature and receipt.commitment.hex() == p.successor)
                return describe(head, op, receipt)
        else:
            require(action == "reserve")

    if initial:
        require(head is None and p.revision == 0)
        head = Checkpoint(id=p.state, identity_id=identity.id, revision=0,
                          commitment=parent, status="READY")
        await account.repo.save(head)
    else:
        require(head.status != "RETIRED" and head.revision == p.revision and head.commitment == parent)
        if action == "reserve":
            require(head.status == "READY")
            op = Operation(id=p.operation, state_id=p.state, parent=p.revision, commitment=parent,
                           reservation=uuid4(), kind=p.kind, input_hash=bytes.fromhex(p.input_hash),
                           expires_at=utcnow() + timedelta(seconds=120), status="RESERVED")
            db.add(op)
            head.status = "RESERVED"
        elif action == "retire":
            op = await outstanding(db, p.state)
            if op:
                op.status = "RETIRED"
            head.status = "RETIRED"
        elif action == "cancel":
            require(head.status == op.status == "RESERVED")
            op.status, head.status = "ABANDONED", "READY"
        elif action == "authorize":
            require(head.status == op.status == "RESERVED" and utcnow() < op.expires_at)
            head.status = op.status = "ARMED"
        elif action == "reject":
            require(head.status == op.status == "ARMED" and op.kind in ("receive", "commit-in"))
            head.status = op.status = "BLOCKED"
        else:
            require(action == "finalize" and head.status == op.status == "ARMED")
            require(p.successor != p.commitment)
            head.status, op.status = "READY", "FINALIZED"
            head.revision += 1
            head.commitment = bytes.fromhex(p.successor)
            receipt = Receipt(operation_id=op.id, state_id=head.id, revision=head.revision,
                              commitment=head.commitment, signature=signature)
            db.add(receipt)

    await db.flush()
    generation_id, sequence, token = await to_thread(
        witness.advance, p.state, fence, await snapshot(db, head), action)
    if not fence:
        fence = Fence(state_id=p.state)
        db.add(fence)
    fence.generation, fence.sequence, fence.token = generation_id, sequence, token
    await db.flush()
    result = describe(head, op, receipt)
    if action == "authorize":
        result["execute_once"] = True
    return result


@router.post("/initialize", dependencies=[Depends(require_origin)])
async def initialize(p: Proof, request: Request, account: Current):
    return await mutate("initialize", p, request, account)


@router.post("/{state}/{action}", dependencies=[Depends(require_origin)])
async def transition(state: UUID, action: Literal["reserve", "authorize", "cancel", "finalize", "reject", "retire"],
                     p: Proof, request: Request, account: Current):
    require(state == p.state)
    return await mutate(action, p, request, account)
