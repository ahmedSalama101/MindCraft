"""Configuration, read from the environment only. No secrets in source.

Production refuses to start with a guessable signing secret: the built-in default and anything
shorter than 32 characters are rejected at construction time, so the app cannot start.
Development and test are left alone so a laptop and the test suite run without ceremony.

The refusal is a plain exception rather than a pydantic ValidationError on purpose: pydantic puts
the rejected input into its error text, and that would print the secret into the logs.
"""
from functools import lru_cache

from pydantic_settings import BaseSettings, SettingsConfigDict

DEFAULT_JWT_SECRET = "change-me-in-production"
MIN_PRODUCTION_JWT_SECRET_LENGTH = 32


class InsecureSecretError(RuntimeError):
    """Raised when production is configured with a JWT secret that can be guessed."""


class Settings(BaseSettings):
    model_config = SettingsConfigDict(env_file=".env", extra="ignore")

    app_name: str = "MindCraft API"
    environment: str = "development"
    log_level: str = "info"

    database_url: str = "postgresql+psycopg://mindcraft:mindcraft@localhost:5432/mindcraft"
    jwt_secret: str = DEFAULT_JWT_SECRET
    access_token_ttl_minutes: int = 30
    refresh_token_ttl_days: int = 30

    storage_backend: str = "local"
    storage_dir: str = "./data/files"
    max_upload_mb: int = 25

    ai_provider: str = ""
    ai_api_key: str = ""

    def is_production(self) -> bool:
        return self.environment.lower() in {"production", "prod"}

    def model_post_init(self, __context: object) -> None:
        assert_production_secret(self)


def assert_production_secret(settings: Settings) -> None:
    """Called from Settings itself and again by get_settings(), so nothing skips it."""
    if not settings.is_production():
        return
    secret = settings.jwt_secret or ""
    if secret == DEFAULT_JWT_SECRET:
        raise InsecureSecretError(
            "JWT_SECRET is still the built-in default. Set a unique secret of at least "
            f"{MIN_PRODUCTION_JWT_SECRET_LENGTH} characters before running in production."
        )
    if len(secret) < MIN_PRODUCTION_JWT_SECRET_LENGTH:
        raise InsecureSecretError(
            "JWT_SECRET is too short for production: it must be at least "
            f"{MIN_PRODUCTION_JWT_SECRET_LENGTH} characters. Generate one with: "
            'python -c "import secrets; print(secrets.token_urlsafe(48))"'
        )


@lru_cache
def get_settings() -> Settings:
    settings = Settings()
    assert_production_secret(settings)
    return settings
