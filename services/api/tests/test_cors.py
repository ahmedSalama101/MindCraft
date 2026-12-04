"""CORS: only the configured browser origins may call the API, and never a wildcard.

No database needed: these are preflight and header checks against the app.
"""
from __future__ import annotations

import pytest
from fastapi.testclient import TestClient

from api.core.config import CorsConfigError, get_settings
from api.main import create_app

APP_ORIGIN = "https://ahmedsalama101.github.io"
FOREIGN_ORIGIN = "https://evil.example"


@pytest.fixture
def build_app(monkeypatch):
    def _build(origins: str | None = None, **env: str) -> TestClient:
        if origins is not None:
            monkeypatch.setenv("CORS_ORIGINS", origins)
        for key, value in env.items():
            monkeypatch.setenv(key, value)
        get_settings.cache_clear()
        return TestClient(create_app())

    yield _build
    get_settings.cache_clear()


def test_preflight_from_the_configured_origin_is_allowed(build_app):
    client = build_app(origins=APP_ORIGIN)
    response = client.options(
        "/api/v1/auth/login",
        headers={
            "Origin": APP_ORIGIN,
            "Access-Control-Request-Method": "POST",
            "Access-Control-Request-Headers": "authorization,content-type",
        },
    )
    assert response.status_code == 200
    assert response.headers["Access-Control-Allow-Origin"] == APP_ORIGIN
    assert response.headers["Access-Control-Allow-Credentials"] == "true"
    assert "POST" in response.headers["Access-Control-Allow-Methods"]


def test_preflight_from_a_foreign_origin_is_refused(build_app):
    client = build_app(origins=APP_ORIGIN)
    response = client.options(
        "/api/v1/auth/login",
        headers={"Origin": FOREIGN_ORIGIN, "Access-Control-Request-Method": "POST"},
    )
    assert response.status_code == 400
    assert "Access-Control-Allow-Origin" not in response.headers


def test_a_simple_request_from_the_configured_origin_gets_the_header(build_app):
    client = build_app(origins=APP_ORIGIN)
    response = client.get("/api/v1/health", headers={"Origin": APP_ORIGIN})
    assert response.status_code == 200
    assert response.headers["Access-Control-Allow-Origin"] == APP_ORIGIN


def test_a_simple_request_from_a_foreign_origin_gets_no_cors_header(build_app):
    client = build_app(origins=APP_ORIGIN)
    response = client.get("/api/v1/health", headers={"Origin": FOREIGN_ORIGIN})
    # the API still answers, it just does not tell the browser the page may read it
    assert "Access-Control-Allow-Origin" not in response.headers


def test_only_listed_origins_are_allowed_when_several_are_configured(build_app):
    client = build_app(origins=f"{APP_ORIGIN}, http://localhost:3000 ,")
    allowed = client.get("/api/v1/health", headers={"Origin": "http://localhost:3000"})
    assert allowed.headers["Access-Control-Allow-Origin"] == "http://localhost:3000"
    refused = client.get("/api/v1/health", headers={"Origin": "http://localhost:4000"})
    assert "Access-Control-Allow-Origin" not in refused.headers


def test_a_wildcard_origin_is_refused_at_startup(build_app):
    with pytest.raises(CorsConfigError) as caught:
        build_app(origins="*")
    assert "CORS_ORIGINS" in str(caught.value)


def test_with_no_origins_configured_nothing_is_shared_cross_origin(build_app):
    client = build_app(origins="")
    response = client.get("/api/v1/health", headers={"Origin": APP_ORIGIN})
    assert response.status_code == 200
    assert "Access-Control-Allow-Origin" not in response.headers


def test_the_retry_after_header_is_exposed_to_browser_callers(build_app):
    """A rate-limited page must be able to read how long to wait."""
    client = build_app(origins=APP_ORIGIN)
    response = client.get("/api/v1/health", headers={"Origin": APP_ORIGIN})
    exposed = response.headers.get("Access-Control-Expose-Headers", "")
    assert "Retry-After" in exposed
