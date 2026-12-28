import asyncio
from datetime import datetime, timedelta, timezone
from uuid import uuid4

import pytest
from alembic import command
from alembic.config import Config
from sqlalchemy import inspect, text
from sqlalchemy.exc import IntegrityError

from app.core.config import Settings
from app.db.models import Device, RefreshToken, Session, User
from app.db.session import make_engine, session_factory


async def tables():
    engine = make_engine(Settings())
    try:
        async with engine.connect() as connection:
            return await connection.run_sync(lambda db: set(inspect(db).get_table_names()))
    finally:
        await engine.dispose()


def test_fresh_schema_and_phase_one_upgrade():
    config = Config("alembic.ini")
    expected = {"users", "devices", "sessions", "refresh_tokens", "alembic_version"}
    expected.update({"device_identities", "device_identity_challenges"})
    expected.update({"state_checkpoints", "state_operations", "state_receipts", "continuity_metadata"})
    assert asyncio.run(tables()) == expected
    command.check(config)
    # Only the disposable test database is reachable from this container.
    try:
        command.downgrade(config, "0001")
        assert asyncio.run(tables()) == {"alembic_version"}
    finally:
        command.upgrade(config, "head")
    assert asyncio.run(tables()) == expected
    command.check(config)


async def rejected(db, statement, params=None):
    with pytest.raises(IntegrityError):
        async with db.begin_nested():
            await db.execute(text(statement), params or {})


async def exercise_constraints():
    engine = make_engine(Settings())
    now = datetime.now(timezone.utc)
    expires = now + timedelta(days=1)
    try:
        async with session_factory(engine)() as db:
            user = User(phone_number="+15550000001", phone_verified_at=now)
            db.add(user)
            await db.flush()
            await rejected(db, "UPDATE users SET display_name='Example' WHERE id=:id", {"id": user.id})
            await rejected(db, "UPDATE users SET username='Bad!', display_name='Example'")
            user.display_name, user.username = "Example", "example"
            await db.flush()
            for phone, username in [(user.phone_number, "other"), ("+15550000002", user.username)]:
                with pytest.raises(IntegrityError):
                    async with db.begin_nested():
                        db.add(User(phone_number=phone, phone_verified_at=now,
                                    username=username, display_name="Duplicate"))
                        await db.flush()

            def device(installation):
                return Device(user_id=user.id, device_name="Browser",
                              platform="web", installation_id=installation)

            original = device(uuid4())
            db.add(original)
            await db.flush()
            first = Session(device_id=original.id, expires_at=expires)
            db.add(first)
            await db.flush()
            other = device(uuid4())
            db.add(other)
            await db.flush()
            db.add(Session(device_id=other.id, expires_at=expires))
            await db.flush()
            with pytest.raises(IntegrityError):
                async with db.begin_nested():
                    db.add(Session(device_id=original.id, expires_at=expires))
                    await db.flush()
            first.revoked_at = now
            await db.flush()
            second = Session(device_id=original.id, expires_at=expires)
            db.add(second)
            await db.flush()
            db.add(RefreshToken(session_id=second.id, token_hash=b"x" * 32, expires_at=expires))
            await db.flush()
            with pytest.raises(IntegrityError):
                async with db.begin_nested():
                    db.add(RefreshToken(session_id=second.id, token_hash=b"x" * 32, expires_at=expires))
                    await db.flush()
            with pytest.raises(IntegrityError):
                async with db.begin_nested():
                    db.add(RefreshToken(session_id=second.id, token_hash=b"y" * 32, expires_at=expires))
                    await db.flush()
            second.revoked_at = original.revoked_at = now
            await db.flush()
            await rejected(db, "UPDATE devices SET revoked_at=NULL WHERE id=:id", {"id": original.id})
            with pytest.raises(IntegrityError):
                async with db.begin_nested():
                    db.add(device(original.installation_id))
                    await db.flush()
            replacement = device(uuid4())
            db.add(replacement)
            await db.flush()
            assert replacement.id != original.id
            await db.rollback()
    finally:
        await engine.dispose()


def test_database_constraints():
    asyncio.run(exercise_constraints())


def test_0003_preserves_existing_session():
    config = Config("alembic.ini")
    session_id = uuid4()

    async def check_data(seed):
        engine = make_engine(Settings())
        try:
            async with session_factory(engine).begin() as db:
                if seed:
                    now = datetime.now(timezone.utc)
                    user = User(phone_number="+12025550199", phone_verified_at=now)
                    db.add(user)
                    await db.flush()
                    device = Device(user_id=user.id, installation_id=uuid4(),
                                    device_name="Existing", platform="web")
                    db.add(device)
                    await db.flush()
                    db.add(Session(id=session_id, device_id=device.id, expires_at=now + timedelta(days=1)))
                    await db.flush()
                    db.add(RefreshToken(session_id=session_id, token_hash=b"a" * 32,
                                        expires_at=now + timedelta(hours=1)))
                else:
                    assert await db.get(Session, session_id) is not None
                    assert await db.scalar(text(
                        "SELECT count(*) FROM refresh_tokens WHERE session_id=:sid"
                    ), {"sid": session_id}) == 1
        finally:
            await engine.dispose()

    command.downgrade(config, "0002")
    try:
        asyncio.run(check_data(True))
    finally:
        command.upgrade(config, "head")
    asyncio.run(check_data(False))
