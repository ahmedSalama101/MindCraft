"""Configuration, read from the environment only. No secrets in source."""
from functools import lru_cache

from pydantic_settings import BaseSettings, SettingsConfigDict


class CorsConfigError(RuntimeError):
    """Raised when the configured browser origins cannot be used safely."""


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

    # Browser origins allowed to call the API, comma separated. Empty means same-origin only, which
    # is what the PWA needs when it talks to the API from the page it is served from. A wildcard is
    # refused at startup: the API carries credentials and user data.
    cors_origins: str = ""

    # Rate limiting and lockout on /auth/login and /auth/register. The window is shared by both.
    rate_limit_enabled: bool = True
    auth_rate_window_seconds: int = 300
    login_ip_limit: int = 20
    login_account_failure_limit: int = 5
    login_lockout_seconds: int = 900
    register_ip_limit: int = 10

    # Set when a proxy the operator controls terminates TLS and sets X-Forwarded-For / -Proto.
    # It decides both the address counted for rate limits and whether HSTS is sent.
    trust_proxy_headers: bool = False

    def is_production(self) -> bool:
        return self.environment.lower() in {"production", "prod"}

    def cors_origin_list(self) -> list[str]:
        """The configured origins, normalised, with no duplicates and no trailing slashes."""
        origins: list[str] = []
        for raw in self.cors_origins.split(","):
            origin = raw.strip().rstrip("/")
            if origin and origin not in origins:
                origins.append(origin)
        return origins


def assert_safe_cors(settings: Settings) -> None:
    """Refuse a wildcard origin. Credentials plus `*` lets any page on the web read user data."""
    for origin in settings.cors_origin_list():
        if origin == "*":
            raise CorsConfigError(
                "CORS_ORIGINS cannot be '*': the API allows credentialed requests, so list the "
                "exact origins that may call it (for example https://ahmedsalama101.github.io)."
            )


@lru_cache
def get_settings() -> Settings:
    return Settings()
