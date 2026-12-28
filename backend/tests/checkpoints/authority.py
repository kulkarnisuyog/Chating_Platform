"""One in-memory witness per isolated test deployment, outside PostgreSQL."""
from threading import Lock
from uuid import uuid4

from fastapi import HTTPException


class Witness:
    def __init__(self):
        self.generation = uuid4()
        self.available = True
        self._last = {}
        self._lock = Lock()

    def check(self, state, fence):
        with self._lock:
            self._compare(state, fence)

    def _compare(self, state, fence):
        if not self.available:
            raise HTTPException(503, "Continuity unavailable")
        actual = (fence.generation, fence.sequence, fence.token) if fence else None
        if (actual != self._last.get(state) or
                (fence is not None and fence.generation != self.generation)):
            raise HTTPException(503, "Continuity mismatch")

    def advance(self, state, old):
        with self._lock:
            self._compare(state, old)
            # Advance before the SQL commit. A lost commit deliberately strands the
            # state instead of letting a restored database reuse a prior grant.
            new = (self.generation, old.sequence + 1 if old else 1, uuid4())
            self._last[state] = new
            return new
