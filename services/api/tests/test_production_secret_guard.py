"""B6: the app refuses to start in production without a real JWT secret."""
from __future__ import annotations

import pytest
from pydantic import ValidationError

from api.core.config import Settings, get_settings
from api.main import create_app


def _settings(**values):
    return Settings(_env_file=None, **values)


@pytest.mark.parametrize("secret", ["change-me-in-production", "change-me-too", "", "short", "  change-me  "])
def test_production_refuses_a_placeholder_or_short_secret(secret):
    with pytest.raises(ValidationError):
        _settings(environment="production", jwt_secret=secret)


def test_production_accepts_a_real_secret():
    assert _settings(environment="production", jwt_secret="x" * 32).is_production()
    assert _settings(environment="prod", jwt_secret="compose-secret-not-for-production").is_production()


def test_development_and_test_keep_the_default_so_local_runs_still_work():
    assert _settings(environment="development").jwt_secret == "change-me-in-production"
    assert _settings(environment="test").jwt_secret == "change-me-in-production"


def test_create_app_does_not_start_in_production_with_the_default_secret(monkeypatch):
    monkeypatch.setenv("ENVIRONMENT", "production")
    monkeypatch.delenv("JWT_SECRET", raising=False)
    get_settings.cache_clear()
    try:
        with pytest.raises(ValidationError):
            create_app()
    finally:
        get_settings.cache_clear()
