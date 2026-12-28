import os
import secrets
from uuid import uuid4

from fastapi.testclient import TestClient

from app.main import app

import pytest
from alembic import command
from alembic.config import Config


@pytest.fixture(scope="session", autouse=True)
def isolated_schema():
    if (os.environ.get("POSTGRES_HOST"), os.environ.get("REDIS_HOST")) != ("test-db", "test-cache"):
        pytest.exit("Use the isolated test scripts", returncode=1)
    os.environ["JWT_SIGNING_SECRET"] = secrets.token_hex(32)
    os.environ["OTP_SECRET"] = secrets.token_hex(32)
    command.upgrade(Config("alembic.ini"), "head")


@pytest.fixture
def api():
    with TestClient(app, client=("192.0.2.15", 443)) as http:
        yield http


@pytest.fixture
def account(api):
    """Create an independent post-OTP account or another device on the same account."""
    def create(username=None, *, phone=None, installation=None):
        phone = phone or f"+1{secrets.randbelow(10**10):010d}"
        grant = api.portal.call(api.app.state.auth._start, phone, installation or uuid4())
        headers = {"Authorization": "Bearer " + grant.public.access_token}
        if username:
            response = api.patch("/api/v1/users/me", headers=headers, json={
                "username": username, "display_name": "Example", "bio": "My bio",
            })
            assert response.status_code == 200
        return headers, grant
    return create
