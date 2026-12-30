"""Private test stack entry point. Faults are controlled by the runner, never by HTTP."""
import os
from pathlib import Path
from uuid import UUID

from fastapi import HTTPException
from sqlalchemy import func, select, update

from app.db.checkpoints import Checkpoint, Fence
from app.main import app, serve
from app.modules.auth.models import Session
from app.modules.identities.models import DeviceIdentity
from .durable import Durable
from .protocol import router

if (os.environ.get("APP_ENV"), os.environ.get("POSTGRES_HOST"), os.environ.get("REDIS_HOST")) != (
    "development", "test-db", "test-cache"
):
    raise RuntimeError("Requires the disposable browser stack")


class BrowserWitness(Durable):
    def advance(self, state, old, snapshot, action):
        result = super().advance(state, old, snapshot, action)
        if Path("/faults/gap").exists():
            raise HTTPException(503, "Test database commit interrupted")
        return result


app.state.witness = BrowserWitness()
app.include_router(router)


@app.middleware("http")
async def checkpoint_faults(request, call_next):
    if request.url.path == "/api/v1/devices/current/identity" and Path("/faults/expire").exists():
        target = UUID(Path("/faults/expire").read_text().strip())
        async with app.state.sessions.begin() as db:
            device = select(DeviceIdentity.device_id).join(Checkpoint).where(Checkpoint.id == target)
            await db.execute(update(Session).where(Session.device_id.in_(device)).values(expires_at=func.now()))
    if request.url.path.startswith("/api/v1/state-checkpoints/"):
        app.state.witness.available = not Path("/faults/offline").exists()
        # Rewind only the mirrored sequence for this test state. The API tests
        # separately restore the entire affected pre-authorization snapshot.
        if Path("/faults/rewind").exists():
            state = UUID(Path("/faults/rewind").read_text().strip())
            async with app.state.sessions.begin() as db:
                await db.execute(update(Fence).where(Fence.state_id == state).values(sequence=Fence.sequence - 1))
    return await call_next(request)


if __name__ == "__main__":
    serve()
