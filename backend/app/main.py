import time
from contextlib import asynccontextmanager
from uuid import uuid4

import uvicorn
from fastapi import FastAPI, Request
from fastapi.responses import JSONResponse
from redis.asyncio import Redis
from redis.asyncio.retry import Retry
from redis.backoff import NoBackoff

from app.core.config import Settings
from app.core.logging import configure, log
from app.db.session import make_engine, session_factory
from app.health import router


@asynccontextmanager
async def lifespan(app):
    engine = None
    cache = None
    try:
        settings = Settings()
        configure(settings)
        log.info("startup")
        engine = make_engine(settings)
        app.state.sessions = session_factory(engine)
        cache = Redis(host=settings.redis_host, socket_connect_timeout=1,
                      socket_timeout=1, retry=Retry(NoBackoff(), 0))
        app.state.redis = cache
        yield
    except Exception:
        log.exception("startup_failed")
        raise
    finally:
        try:
            if cache is not None:
                await cache.aclose()
        finally:
            if engine is not None:
                await engine.dispose()
            log.info("shutdown")


app = FastAPI(lifespan=lifespan)
app.include_router(router)


@app.middleware("http")
async def access_log(request: Request, call_next):
    start = time.monotonic()
    request_id = str(uuid4())
    request.state.request_id = request_id
    error = None
    try:
        response = await call_next(request)
    except Exception as exc:
        error = exc
        response = JSONResponse({"detail": "Internal error"}, status_code=500)
    response.headers["X-Request-ID"] = request_id
    method = request.method
    log.log(40 if error else 20, "request", exc_info=error, extra={
        "request_id": request_id,
        "method": method if method in {"GET", "POST", "PUT", "PATCH", "DELETE",
                                       "OPTIONS", "HEAD"} else "OTHER",
        "path": getattr(request.scope.get("route"), "path", "<unmatched>"),
        "status": response.status_code,
        "duration_ms": round((time.monotonic() - start) * 1000, 2),
    })
    return response


if __name__ == "__main__":
    uvicorn.run(app, host="0.0.0.0", port=8000, log_config=None, access_log=False)
