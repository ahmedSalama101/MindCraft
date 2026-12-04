"""Security headers on every response, and HSTS only over HTTPS.

These tests need no database: they look at the headers the app adds around whatever the route
answers.
"""
from __future__ import annotations

import pytest
from fastapi.testclient import TestClient

from api.core.config import get_settings
from api.main import create_app

EXPECTED = {
    "X-Content-Type-Options": "nosniff",
    "X-Frame-Options": "DENY",
    "Referrer-Policy": "no-referrer",
}


@pytest.fixture
def build_app(monkeypatch):
    def _build(**env: str) -> TestClient:
        for key, value in env.items():
            monkeypatch.setenv(key, value)
        get_settings.cache_clear()
        return TestClient(create_app())

    yield _build
    get_settings.cache_clear()


def test_health_carries_the_security_headers_and_still_answers_json(build_app):
    client = build_app()
    response = client.get("/api/v1/health")
    assert response.status_code == 200
    for name, value in EXPECTED.items():
        assert response.headers[name] == value
    assert "frame-ancestors 'none'" in response.headers["Content-Security-Policy"]
    assert "camera=()" in response.headers["Permissions-Policy"]
    assert response.json()["status"] in {"ok", "degraded"}


def test_the_root_health_alias_carries_them_too(build_app):
    response = build_app().get("/health")
    assert response.status_code == 200
    for name, value in EXPECTED.items():
        assert response.headers[name] == value


def test_error_responses_carry_the_headers(build_app):
    response = build_app().get("/no-such-endpoint")
    assert response.status_code == 404
    for name, value in EXPECTED.items():
        assert response.headers[name] == value
    assert response.json()["error"]["code"] in {"not_found", "method_not_allowed"}


def test_hsts_is_not_sent_over_plain_http(build_app):
    response = build_app().get("/api/v1/health")
    assert "Strict-Transport-Security" not in response.headers


def test_hsts_is_not_sent_from_a_forwarded_header_unless_the_proxy_is_trusted(build_app):
    client = build_app(TRUST_PROXY_HEADERS="false")
    response = client.get("/api/v1/health", headers={"X-Forwarded-Proto": "https"})
    assert "Strict-Transport-Security" not in response.headers


def test_hsts_is_sent_behind_a_trusted_proxy_that_says_https(build_app):
    client = build_app(TRUST_PROXY_HEADERS="true")
    response = client.get("/api/v1/health", headers={"X-Forwarded-Proto": "https"})
    assert response.headers["Strict-Transport-Security"] == "max-age=31536000; includeSubDomains"


def test_hsts_is_not_sent_behind_a_trusted_proxy_over_http(build_app):
    client = build_app(TRUST_PROXY_HEADERS="true")
    response = client.get("/api/v1/health", headers={"X-Forwarded-Proto": "http"})
    assert "Strict-Transport-Security" not in response.headers


def test_the_openapi_docs_still_load(build_app):
    """The policy must not break the HTML pages FastAPI serves for its own docs."""
    response = build_app().get("/docs")
    assert response.status_code == 200
    assert response.headers["Content-Security-Policy"] == "frame-ancestors 'none'; base-uri 'none'; object-src 'none'"


def test_a_json_error_keeps_its_shape(build_app):
    response = build_app().post("/api/v1/auth/login", json={"email": "not-an-email", "password": "x"})
    assert response.status_code == 422
    assert set(response.json()["error"]) == {"code", "message", "details"}
    assert response.headers["X-Content-Type-Options"] == "nosniff"
