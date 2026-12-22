from sqlalchemy.ext.asyncio import async_sessionmaker, create_async_engine
from sqlalchemy.orm import DeclarativeBase

from app.core.config import Settings


class Base(DeclarativeBase):
    pass


def make_engine(settings: Settings):
    return create_async_engine(
        settings.database_url, pool_pre_ping=True, hide_parameters=True,
        connect_args={"timeout": 1, "command_timeout": 1},
    )


def session_factory(engine):
    return async_sessionmaker(engine, expire_on_commit=False)
