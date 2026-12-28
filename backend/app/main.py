import ssl
import time
from contextlib import asynccontextmanager
from uuid import uuid4

import uvicorn
from fastapi import FastAPI, Request
from fastapi.exceptions import RequestValidationError
from fastapi.responses import JSONResponse
from redis.asyncio import Redis
from redis.asyncio.retry import Retry
from redis.backoff import NoBackoff

from app.core.config import Settings
from app.core.logging import configure, log
from app.core.rate_limit import AccountLimits
from app.db.session import make_engine, session_factory
from app.health import router
from app.modules.auth.router import router as auth_router
from app.modules.auth.service import OtpService
from app.modules.auth.sessions import SessionService
from app.modules.devices.router import router as devices_router
from app.modules.identities.router import router as identities_router
from app.modules.users.router import router as users_router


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
        app.state.limits = AccountLimits(settings, cache)
        app.state.otp = OtpService(settings, cache)
        app.state.auth = SessionService(settings, app.state.sessions, app.state.otp)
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


app = FastAPI(title="Frap-E API", lifespan=lifespan)
app.include_router(router)
app.include_router(auth_router)
app.include_router(devices_router)
app.include_router(identities_router)
app.include_router(users_router)


@app.exception_handler(RequestValidationError)
async def invalid_input(request: Request, exc: RequestValidationError):
    # Never reflect a phone number or submitted OTP in validation errors.
    return JSONResponse({"detail": "Invalid request"}, status_code=422)


@app.middleware("http")
async def access_log(request: Request, call_next):
    start = time.monotonic()
    request_id = str(uuid4())
    request.state.request_id = request_id
    if request.method == "POST" and request.scope["path"].startswith("/api/v1/devices/current/identity"):
        size = request.headers.get("content-length", "")
        if not size.isascii() or not size.isdigit() or len(size) > 4 or int(size) > 4096:
            return JSONResponse({"detail": "Invalid request size"}, status_code=413,
                                headers={"Cache-Control": "no-store"})
    error = None
    try:
        response = await call_next(request)
    except Exception as exc:
        error = exc
        response = JSONResponse({"detail": "Internal error"}, status_code=500)
    response.headers["X-Request-ID"] = request_id
    if request.scope["path"].startswith("/api/v1/"):
        response.headers["Cache-Control"] = "no-store"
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


def serve():
    try:
        ssl.create_default_context(cafile="/run/frape-ca/root.crt")
    except OSError:
        raise SystemExit("TLS startup failed: expected a readable root.crt certificate file. Run setup first.") from None
    uvicorn.run(app, uds="/run/relay/api.sock", proxy_headers=False,
                log_config=None, access_log=False)


if __name__ == "__main__":
    serve()
