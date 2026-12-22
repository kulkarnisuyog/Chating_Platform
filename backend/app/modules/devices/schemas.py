from datetime import datetime
from uuid import UUID

from pydantic import BaseModel, ConfigDict, Field, field_validator

from app.core.text import plain_text


class DeviceRename(BaseModel):
    model_config = ConfigDict(extra="forbid")
    device_name: str = Field(max_length=100)

    @field_validator("device_name")
    @classmethod
    def visible(cls, value: str) -> str:
        return plain_text(value)


class DeviceInfo(BaseModel):
    id: UUID
    device_name: str
    platform: str
    created_at: datetime
    last_seen_at: datetime
    current: bool
    has_active_session: bool
