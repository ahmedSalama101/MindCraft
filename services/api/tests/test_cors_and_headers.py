"""CORS and the security headers, asserted as the exact values a browser sees.

The point of these tests is the value of `Access-Control-Allow-Origin`, not a 200: a preflight
that answers 200 without the right origin still blocks the PWA.
"""
import pytest
from fastapi.testclient import TestClient

from api.core.config import get_settings
from api.core.http_security import HSTS_VALUE
from api.main import create_app

PRODUCTION_ORIGIN = "https://mindcraft-topaz.vercel.app"
UNLISTED_ORIGIN = "https://evil.example"


@pytest.fixture(scope="module")
def cors_client() -> TestClient:
    return TestClient(create_app())


def preflight(client: TestClient, origin: str, method: str = "POST"):
    return client.options(
        "/api/v1/auth/login",
        headers={
            "Origin": origin,
            "Access-Control-Request-Method": method,
            "Access-Control-Request-Headers": "authorization,content-type",
        },
    )


def test_preflight_from_the_production_origin_is_allowed(cors_client):
    response = preflight(cors_client, PRODUCTION_ORIGIN)
    assert response.status_code == 200, response.text
    assert response.headers["access-control-allow-origin"] == PRODUCTION_ORIGIN
    methods = {m.strip().upper() for m in response.headers["access-control-allow-methods"].split(",")}
    assert {"GET", "POST", "PATCH", "DELETE"} <= methods
    allowed = {h.strip().lower() for h in response.headers["access-control-allow-headers"].split(",")}
    assert {"authorization", "content-type", "if-match"} <= allowed
    assert response.headers["access-control-max-age"] == "600"
    # Tokens travel in the Authorization header, so cookies must never be allowed.
    assert "access-control-allow-credentials" not in response.headers


def test_preflight_from_an_unlisted_origin_is_refused(cors_client):
    response = preflight(cors_client, UNLISTED_ORIGIN)
    assert response.status_code == 400, response.text
    assert "access-control-allow-origin" not in response.headers


def test_simple_request_from_an_unlisted_origin_gets_no_allow_origin(cors_client):
    response = cors_client.get("/api/v1/health", headers={"Origin": UNLISTED_ORIGIN})
    assert "access-control-allow-origin" not in response.headers


def test_simple_request_from_the_production_origin_echoes_it(cors_client):
    response = cors_client.get("/api/v1/health", headers={"Origin": PRODUCTION_ORIGIN})
    assert response.headers["access-control-allow-origin"] == PRODUCTION_ORIGIN
    assert "origin" in response.headers.get("vary", "").lower()
    assert "access-control-expose-headers" in response.headers


def test_allowed_origins_come_from_the_environment(monkeypatch):
    monkeypatch.setenv("CORS_ALLOWED_ORIGINS", "https://notes.example/ , http://localhost:5173")
    get_settings.cache_clear()
    try:
        client = TestClient(create_app())
        assert preflight(client, "https://notes.example").headers["access-control-allow-origin"] == "https://notes.example"
        assert preflight(client, "http://localhost:5173").headers["access-control-allow-origin"] == "http://localhost:5173"
        # The production origin is no longer configured, so it is refused.
        assert preflight(client, PRODUCTION_ORIGIN).status_code == 400
    finally:
        get_settings.cache_clear()


def test_every_response_carries_the_browser_security_headers(cors_client):
    response = cors_client.get("/api/v1/health")
    assert response.status_code == 200
    assert response.headers["x-content-type-options"] == "nosniff"
    assert response.headers["referrer-policy"] == "no-referrer"
    assert response.headers["x-frame-options"] == "DENY"
    assert response.headers["cache-control"] == "no-store"
    assert "camera=()" in response.headers["permissions-policy"]


def test_error_responses_carry_the_same_headers(cors_client):
    response = cors_client.get("/api/v1/notes/does-not-exist")
    assert response.status_code == 401, response.text
    assert response.headers["x-content-type-options"] == "nosniff"
    assert response.headers["cache-control"] == "no-store"


def test_hsts_is_sent_only_over_https_in_production(monkeypatch):
    monkeypatch.setenv("ENVIRONMENT", "production")
    monkeypatch.setenv("JWT_SECRET", "a-real-secret-for-this-production-test")
    get_settings.cache_clear()
    try:
        client = TestClient(create_app())
        over_tls = client.get("/api/v1/health", headers={"X-Forwarded-Proto": "https"})
        assert over_tls.headers["strict-transport-security"] == HSTS_VALUE
        plain = client.get("/api/v1/health")
        assert "strict-transport-security" not in plain.headers
    finally:
        get_settings.cache_clear()


def test_hsts_is_never_sent_outside_production(monkeypatch):
    monkeypatch.setenv("ENVIRONMENT", "test")
    get_settings.cache_clear()
    try:
        client = TestClient(create_app())
        response = client.get("/api/v1/health", headers={"X-Forwarded-Proto": "https"})
        assert "strict-transport-security" not in response.headers
    finally:
        get_settings.cache_clear()
