"""Test-only entry point. This module is absent from the runtime image."""

from fastapi import Request

from app.core.ingress import client_ip
from app.main import app, serve


@app.get("/api/v1/ingress-probe")
async def inspect_peer(request: Request):
    return {
        "ip": client_ip(request),
        "xff": request.headers.getlist("x-forwarded-for"),
        "real": request.headers.getlist("x-real-ip"),
        "forwarded": request.headers.getlist("forwarded"),
    }


if __name__ == "__main__":
    serve()
