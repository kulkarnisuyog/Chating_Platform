import asyncio
import json
import logging
import os
import sys
from unittest.mock import AsyncMock
from uuid import UUID

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import text

from app.core.logging import SafeFormatter
from app.health import probe
from app.main import app


@pytest.fixture
def client(monkeypatch):
    monkeypatch.setenv("POSTGRES_PASSWORD", os.getenv("POSTGRES_PASSWORD", "unused"))
    with TestClient(app) as http:
        yield http


def test_live_and_ids(client):
    first = client.get("/health/live", headers={"X-Request-ID": "untrusted"})
    assert first.json() == {"status": "alive"}
    assert UUID(first.headers["X-Request-ID"]).version == 4
    assert first.headers["X-Request-ID"] != client.get("/health/live").headers["X-Request-ID"]


@pytest.mark.parametrize("db,redis", [(True, True), (False, True), (True, False)])
def test_ready(client, monkeypatch, db, redis):
    monkeypatch.setattr("app.health.postgres_ping", AsyncMock(return_value=db))
    monkeypatch.setattr(app.state.redis, "ping", AsyncMock(return_value=redis))
    response = client.get("/health/ready")
    assert response.status_code == (200 if db and redis else 503)
    assert response.json()["postgres"] is db
    assert response.json()["redis"] is redis
    assert client.get("/health/live").status_code == 200


def test_timeout():
    assert not asyncio.run(probe("redis", lambda: asyncio.sleep(10), timeout=0.01))


@pytest.mark.parametrize("production", [True, False])
def test_log_safety(production):
    try:
        raise ValueError("postgresql://password token cookie 123456 +15551234567")
    except Exception:
        record = logging.LogRecord("relay", logging.ERROR, "", 1, "redis_failed",
                                   (), sys.exc_info())
    output = SafeFormatter(production).format(record)
    assert "test_log_safety" in output
    for secret in ("postgresql", "password", "token", "cookie", "123456", "15551234567"):
        assert secret not in output
    if production:
        assert json.loads(output)["event"] == "redis_failed"


def test_request_logs(capsys, monkeypatch):
    monkeypatch.setenv("POSTGRES_PASSWORD", "unused")
    with TestClient(app) as client:
        response = client.post("/private-canary?otp=canary", content="canary",
                           headers={"Authorization": "Bearer canary", "Cookie": "id=canary"})
    output = capsys.readouterr().out
    assert "canary" not in output
    for value in ("POST", "<unmatched>", "404", "duration_ms", response.headers["X-Request-ID"]):
        assert value in output


def test_integration(client):
    async def current_revision():
        async with app.state.sessions() as session:
            return await session.scalar(text("SELECT version_num FROM alembic_version"))

    assert client.portal.call(current_revision) == "0001"
    assert client.get("/health/ready").json() == {
        "status": "ready", "postgres": True, "redis": True,
    }
