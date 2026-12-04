"""Production must refuse a guessable JWT secret; development and test must not care."""
import pytest

from api.core.config import (
    DEFAULT_JWT_SECRET,
    MIN_PRODUCTION_JWT_SECRET_LENGTH,
    InsecureSecretError,
    Settings,
    get_settings,
)

LONG_SECRET = "y" * MIN_PRODUCTION_JWT_SECRET_LENGTH
DISTINCTIVE_SHORT_SECRET = "zz-short-and-distinctive-zz"


def test_production_refuses_the_default_secret():
    with pytest.raises(InsecureSecretError) as caught:
        Settings(environment="production", jwt_secret=DEFAULT_JWT_SECRET)
    assert "default" in str(caught.value).lower()


def test_production_refuses_a_short_secret_without_echoing_it():
    with pytest.raises(InsecureSecretError) as caught:
        Settings(environment="production", jwt_secret=DISTINCTIVE_SHORT_SECRET)
    message = str(caught.value)
    assert "too short" in message.lower()
    assert str(MIN_PRODUCTION_JWT_SECRET_LENGTH) in message
    assert DISTINCTIVE_SHORT_SECRET not in message


def test_production_accepts_a_long_secret():
    settings = Settings(environment="production", jwt_secret=LONG_SECRET)
    assert settings.jwt_secret == LONG_SECRET
    assert settings.is_production()


@pytest.mark.parametrize("environment", ["development", "test"])
def test_development_and_test_run_without_a_production_secret(environment):
    settings = Settings(environment=environment, jwt_secret=DEFAULT_JWT_SECRET)
    assert settings.jwt_secret == DEFAULT_JWT_SECRET
    assert not settings.is_production()


def test_the_prod_alias_is_treated_as_production():
    with pytest.raises(InsecureSecretError):
        Settings(environment="prod", jwt_secret=DEFAULT_JWT_SECRET)


def test_the_app_refuses_to_start_in_production_with_a_weak_secret(monkeypatch):
    from api.main import create_app

    monkeypatch.setenv("ENVIRONMENT", "production")
    monkeypatch.setenv("JWT_SECRET", DEFAULT_JWT_SECRET)
    get_settings.cache_clear()
    try:
        with pytest.raises(InsecureSecretError):
            create_app()
    finally:
        monkeypatch.undo()
        get_settings.cache_clear()


def test_the_app_starts_in_test_with_the_default_secret():
    assert get_settings().jwt_secret == DEFAULT_JWT_SECRET
    from api.main import create_app

    assert create_app() is not None
