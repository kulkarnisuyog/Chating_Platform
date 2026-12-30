"""Synthetic group parents only. Real signed group ordering belongs to 3.5."""
import time
from concurrent.futures import ThreadPoolExecutor
from threading import Barrier
from uuid import uuid4

import pytest
from fastapi import HTTPException

from .durable import call, require


def check_invitation(evidence, *, roster, proposals, pending_removal=False,
                     sensitive=False, verified=False, changed_key=False):
    # Synthetic application inputs. Only the order and lineage are supplied
    # by the authority. An order cannot establish recipient trust.
    require(call(**evidence))
    require(roster == {"alice", "bob"} and proposals == {"add-bob"})
    require(not pending_removal and not changed_key and (not sensitive or verified))


def initialize():
    state = str(uuid4())
    ready = dict(identity=str(uuid4()), state=state, status="READY", revision=0, commitment="01"*32)
    base = dict(generation=call(), state=state)
    token = call(**base, seq=0, token=None, action="initialize", snapshot=ready)
    return dict(base, token=token, seq=1), ready


def reserve(parent, head, ready):
    reserved = dict(ready, status="RESERVED", reservation=str(uuid4()), operation=str(uuid4()),
                    kind="commit-out", input_hash="02"*32, expires_at=time.time()+120)
    token = call(**head, parent=parent, action="reserve", snapshot=reserved)
    return dict(head, parent=parent, seq=head["seq"]+1, token=token), reserved


def race(left, right):
    barrier = Barrier(2, timeout=8)

    def attempt(fn):
        barrier.wait()
        try:
            return fn()
        except HTTPException as exc:
            assert exc.status_code == 503
            return None

    with ThreadPoolExecutor(2) as pool:
        results = list(pool.map(attempt, [left, right]))
    assert results.count(None) == 1
    return results


@pytest.mark.parametrize("finish", ["retire", "finalize"])
def test_one_sealed_parent(finish):
    parent = str(uuid4())
    members = [initialize(), initialize()]
    results = race(*(lambda m=m: reserve(parent, *m) for m in members))
    loser = results.index(None)
    held, reservation = results[1-loser]
    armed = dict(reservation, status="ARMED")
    token = call(**held, action="authorize", snapshot=armed)
    sealed = dict(held, seq=3, token=token)
    ready = members[1-loser][1]
    invitation = dict(roster={"alice", "bob"}, proposals={"add-bob"})
    with pytest.raises(HTTPException):
        check_invitation(dict(sealed, ordered_parent=parent, expected=dict(armed, parent=parent)),
                         **invitation)
    with pytest.raises(HTTPException):
        call(**sealed, action="cancel", snapshot=ready)
    if finish == "retire":
        after = dict(ready, status="RETIRED")
    else:
        receipt = dict(operation=armed["operation"], revision=1, commitment="03"*32)
        after = dict(ready, revision=1, commitment=receipt["commitment"], receipt=receipt)
    result = call(**sealed, action=finish, snapshot=after)
    evidence = dict(generation=held["generation"], state=held["state"], seq=4, token=result, expected=after)
    assert call(**evidence)
    evidence["ordered_parent"] = parent
    if finish == "retire":
        with pytest.raises(HTTPException):
            check_invitation(evidence, **invitation)
    else:
        check_invitation(evidence, **invitation)
        check_invitation(evidence, **invitation, sensitive=True, verified=True)
        for change in (dict(roster={"alice", "eve"}), dict(proposals=set()), dict(pending_removal=True),
                       dict(sensitive=True), dict(changed_key=True)):
            with pytest.raises(HTTPException):
                check_invitation(evidence, **(invitation | change))
        with pytest.raises(HTTPException):
            check_invitation(dict(evidence, ordered_parent=str(uuid4())), **invitation)
    with pytest.raises(HTTPException):
        reserve(parent, *members[loser])
    with pytest.raises(HTTPException):
        call(**sealed, action=finish, snapshot=after)


def test_authority_cancel_race_and_delayed_writer():
    parent = str(uuid4())
    head, ready = initialize()
    held, old = reserve(parent, head, ready)
    cancelled = call(**held, action="cancel", snapshot=ready)
    replacement, new = reserve(parent, dict(head, seq=3, token=cancelled), ready)
    for stale in (held, replacement):
        with pytest.raises(HTTPException):
            call(**stale, action="authorize", snapshot=dict(old, status="ARMED"))
    armed = dict(new, status="ARMED")
    cancel, grant = race(lambda: call(**replacement, action="cancel", snapshot=ready),
                         lambda: call(**replacement, action="authorize", snapshot=armed))
    expected = ready if cancel else dict(armed, parent=parent)
    assert call(generation=head["generation"], state=head["state"], seq=5,
                token=cancel or grant, expected=expected)
    with pytest.raises(HTTPException):
        call(**replacement, action="authorize", snapshot=armed)
    if grant:
        with pytest.raises(HTTPException):
            reserve(parent, *initialize())
    else:
        reserve(parent, *initialize())
