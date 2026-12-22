import os
import secrets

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
