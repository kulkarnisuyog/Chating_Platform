from typing import Annotated
from uuid import UUID

from pydantic import BaseModel, ConfigDict, Field, field_validator, model_validator

from app.core.text import plain_text

Handle = Annotated[str, Field(pattern=r"^[a-zA-Z0-9_]{5,32}$")]


class ProfileUpdate(BaseModel):
    model_config = ConfigDict(extra="forbid")
    username: Handle | None = None
    display_name: str | None = Field(default=None, max_length=64)
    bio: str | None = Field(default=None, max_length=160)

    @field_validator("username")
    @classmethod
    def canonical(cls, value):
        if value is None:
            raise ValueError("Username cannot be cleared")
        return value.lower()

    @field_validator("display_name")
    @classmethod
    def visible(cls, value):
        if value is None:
            raise ValueError("Display name cannot be cleared")
        return plain_text(value)

    @field_validator("bio")
    @classmethod
    def biography(cls, value):
        return plain_text(value) if value else None

    @model_validator(mode="after")
    def nonempty(self):
        if not self.model_fields_set:
            raise ValueError("No changes supplied")
        return self


class MyProfile(BaseModel):
    id: UUID
    phone_number: str
    username: str | None
    display_name: str | None
    bio: str | None
    is_active: bool
    onboarding_required: bool


class SearchEntry(BaseModel):
    id: UUID
    username: str
    display_name: str


class PublicProfile(SearchEntry):
    bio: str | None


class SearchPage(BaseModel):
    items: list[SearchEntry]
    next_cursor: str | None
