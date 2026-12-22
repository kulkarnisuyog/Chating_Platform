from typing import Literal

from pydantic import Field, SecretStr
from pydantic_settings import BaseSettings, SettingsConfigDict
from sqlalchemy import URL


class Settings(BaseSettings):
    model_config = SettingsConfigDict(hide_input_in_errors=True)
    postgres_password: SecretStr = Field(min_length=1)
    postgres_host: str = "localhost"
    postgres_port: int = 5432
    redis_host: str = "localhost"
    app_env: Literal["development", "production"] = "development"
    log_level: Literal["DEBUG", "INFO", "WARNING", "ERROR", "CRITICAL"] = "INFO"

    @property
    def database_url(self) -> URL:
        return URL.create(
            "postgresql+asyncpg", username="relay", database="relay",
            password=self.postgres_password.get_secret_value(),
            host=self.postgres_host, port=self.postgres_port,
        )
