"""Configuration, read from the environment only. No secrets in source."""
from functools import lru_cache

from pydantic_settings import BaseSettings, SettingsConfigDict


class Settings(BaseSettings):
    model_config = SettingsConfigDict(env_file=".env", extra="ignore")

    app_name: str = "MindCraft API"
    environment: str = "development"
    log_level: str = "info"

    database_url: str = "postgresql+psycopg://mindcraft:mindcraft@localhost:5432/mindcraft"
    jwt_secret: str = "change-me-in-production"
    access_token_ttl_minutes: int = 30
    refresh_token_ttl_days: int = 30

    storage_backend: str = "local"
    storage_dir: str = "./data/files"
    max_upload_mb: int = 25

    ai_provider: str = ""
    ai_api_key: str = ""

    def is_production(self) -> bool:
        return self.environment.lower() in {"production", "prod"}


@lru_cache
def get_settings() -> Settings:
    return Settings()
