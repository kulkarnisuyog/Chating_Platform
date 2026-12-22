import asyncio

from fastapi import APIRouter, Request, Response
from sqlalchemy import text

from app.core.logging import log

router = APIRouter()


async def postgres_ping(sessions):
    async with sessions() as session:
        return await session.scalar(text("SELECT 1")) == 1


async def probe(name, operation, timeout=2):
    try:
        async with asyncio.timeout(timeout):
            if not await operation():
                raise RuntimeError()
        return True
    except Exception:
        log.exception(f"{name}_failed")
        return False


@router.get("/health/live")
async def live():
    return {"status": "alive"}


@router.get("/health/ready")
async def ready(request: Request, response: Response):
    state = request.app.state
    db, cache = await asyncio.gather(
        probe("postgres", lambda: postgres_ping(state.sessions)),
        probe("redis", state.redis.ping),
    )
    response.headers["Cache-Control"] = "no-store"
    if not (db and cache):
        response.status_code = 503
    return {"status": "ready" if db and cache else "unavailable",
            "postgres": db, "redis": cache}
