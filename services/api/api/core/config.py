"""Configuration, read from the environment only. No secrets in source."""
import logging
from functools import lru_cache

from pydantic import model_validator
from pydantic_settings import BaseSettings, SettingsConfigDict

# Values that ship in source, in .env.example or in docs. None of them may sign a production token.
PLACEHOLDER_JWT_SECRETS = frozenset({"", "change-me-in-production", "change-me-too", "change-me", "secret", "changeme"})
WEAK_JWT_SECRET_LENGTH = 32  # below this we warn loudly; we never refuse on length alone


class Settings(BaseSettings):
    model_config = SettingsConfigDict(env_file=".env", extra="ignore")

    app_name: str = "MindCraft API"
    environment: str = "development"
    log_level: str = "info"

    database_url: str = "postgresql+psycopg://mindcraft:mindcraft@localhost:5432/mindcraft"
    jwt_secret: str = "change-me-in-production"
    access_token_ttl_minutes: int = 30
    refresh_token_ttl_days: int = 30

    # The PWA runs on Vercel and calls this API from another origin, so the allowed
    # origins are configuration, not source. Comma-separated; a trailing slash is ignored.
    cors_allowed_origins: str = (
        "https://mindcraft-topaz.vercel.app,http://localhost:3000,http://127.0.0.1:3000"
    )

    # Rate limits, in hits per window, for the endpoints an attacker can hammer. The limiter is
    # in-process (see api/core/rate_limit.py): it resets on restart and does not span instances.
    rate_limit_enabled: bool = True
    rate_limit_register_per_ip: int = 10
    rate_limit_register_window_seconds: int = 3600
    rate_limit_login_per_ip: int = 10
    rate_limit_login_per_account: int = 5
    rate_limit_login_window_seconds: int = 60
    rate_limit_refresh_per_ip: int = 30
    rate_limit_refresh_window_seconds: int = 60
    # Authenticated traffic, counted per principal: an API token, or a user's session.
    rate_limit_token_per_minute: int = 120
    rate_limit_uploads_per_hour: int = 20

    storage_backend: str = "local"
    storage_dir: str = "./data/files"
    # Used when STORAGE_BACKEND=s3. Any S3-compatible store: AWS S3, R2, B2, MinIO, a Neon bucket.
    s3_bucket: str = ""
    s3_endpoint_url: str = ""
    s3_region: str = ""
    s3_access_key_id: str = ""
    s3_secret_access_key: str = ""
    s3_prefix: str = "mindcraft"
    max_upload_mb: int = 25

    ai_provider: str = ""
    ai_api_key: str = ""

    @model_validator(mode="after")
    def _require_a_real_secret_in_production(self) -> "Settings":
        if not self.is_production():
            return self
        secret = self.jwt_secret.strip()
        if secret.lower() in PLACEHOLDER_JWT_SECRETS:
            raise ValueError("JWT_SECRET must be set to a real secret when ENVIRONMENT is production")
        if len(secret) < WEAK_JWT_SECRET_LENGTH:
            logging.getLogger("mindcraft.config").warning(
                "JWT_SECRET is shorter than %d characters. Use a long random value; HS256 tokens are only as strong as it is.",
                WEAK_JWT_SECRET_LENGTH,
            )
        return self

    def allowed_origins(self) -> list[str]:
        return [origin.strip().rstrip("/") for origin in self.cors_allowed_origins.split(",") if origin.strip()]

    def is_production(self) -> bool:
        return self.environment.lower() in {"production", "prod"}


@lru_cache
def get_settings() -> Settings:
    return Settings()
