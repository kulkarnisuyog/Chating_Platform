from pathlib import Path
from uuid import UUID, uuid4

from fastapi import HTTPException
from redis.asyncio import Redis
from redis.exceptions import RedisError

from app.core.config import Settings
from app.core.logging import log

SCRIPT = Path(__file__).with_name("account_limit.lua").read_text(encoding="utf-8")


class AccountLimits:
    def __init__(self, settings: Settings, redis: Redis):
        self.redis = redis
        self.windows = {
            "search": (60, settings.search_per_minute, 86400, settings.search_per_day),
            "lookup": (60, settings.lookup_per_minute, 86400, settings.lookup_per_day),
            "profile": (900, settings.profile_edits_per_15m),
            "rename": (900, settings.device_renames_per_15m),
            "identity-device": (600, settings.identity_challenges_per_10m),
            "identity-account": (3600, settings.identity_challenges_per_hour),
            "identity-attempt": (600, settings.identity_attempts_per_10m),
        }

    async def check(self, action: str, user_id: UUID):
        key = f"quota:{action}:{user_id}"
        try:
            delay = await self.redis.eval(SCRIPT, 1, key, uuid4().hex, *self.windows[action])
        except (RedisError, TimeoutError):
            log.exception("redis_failed")
            raise HTTPException(503, "Rate limit service unavailable") from None
        if delay:
            raise HTTPException(429, "Try again later", headers={"Retry-After": str(delay)})
