import asyncio

from alembic import context

from app.core.config import Settings
from app.core.logging import configure, log
from app.db import models  # Register mapped tables before loading metadata.
from app.db.session import Base, make_engine


def migrate(connection=None):
    context.configure(connection=connection, dialect_name="postgresql",
                      target_metadata=Base.metadata)
    with context.begin_transaction():
        context.run_migrations()


async def online(settings):
    engine = make_engine(settings)
    try:
        async with engine.connect() as connection:
            await connection.run_sync(migrate)
    finally:
        await engine.dispose()


if context.is_offline_mode():
    migrate()
else:
    settings = Settings()
    configure(settings)
    try:
        asyncio.run(online(settings))
    except Exception:
        log.exception("migration_failed")
        raise SystemExit(1) from None
