"""Rate limiting on register, login and refresh.

The limiter runs before the database, so these tests do not need Postgres: what matters is
whether the request gets past the limiter, not what the route does afterwards.
"""
import time

import pytest
from fastapi.testclient import TestClient

from api.core.config import get_settings
from api.core.rate_limit import RateLimiter, client_ip
from api.main import create_app

CREDENTIALS = {"email": "someone@example.com", "password": "correct horse battery"}


def login(client: TestClient, email: str = CREDENTIALS["email"], ip: str | None = None):
    headers = {"X-Forwarded-For": ip} if ip else {}
    return client.post("/api/v1/auth/login", json={"email": email, "password": CREDENTIALS["password"]}, headers=headers)


def register(client: TestClient, email: str, ip: str | None = None):
    headers = {"X-Forwarded-For": ip} if ip else {}
    return client.post(
        "/api/v1/auth/register",
        json={"email": email, "password": CREDENTIALS["password"], "workspace_name": "Personal"},
        headers=headers,
    )


@pytest.fixture(scope="module")
def api() -> TestClient:
    return TestClient(create_app(), raise_server_exceptions=False)


# --- the limiter itself -------------------------------------------------------


def test_limiter_allows_the_limit_then_refuses(monkeypatch):
    clock = {"now": 1000.0}
    monkeypatch.setattr(time, "monotonic", lambda: clock["now"])
    limiter = RateLimiter()
    assert [limiter.hit("k", 3, 60) for _ in range(3)] == [0.0, 0.0, 0.0]
    wait = limiter.hit("k", 3, 60)
    assert 0 < wait <= 60
    # Refused hits do not count, so hammering does not push the window further out.
    assert limiter.hit("k", 3, 60) == pytest.approx(wait, abs=0.01)
    clock["now"] += 61
    assert limiter.hit("k", 3, 60) == 0.0


def test_limiter_keys_are_independent(monkeypatch):
    monkeypatch.setattr(time, "monotonic", lambda: 1000.0)
    limiter = RateLimiter()
    assert limiter.hit("a", 1, 60) == 0.0
    assert limiter.hit("b", 1, 60) == 0.0
    assert limiter.hit("a", 1, 60) > 0


def test_client_ip_prefers_the_leftmost_forwarded_address():
    assert client_ip("203.0.113.7, 10.0.0.1", "10.0.0.1") == "203.0.113.7"
    assert client_ip(None, "10.0.0.1") == "10.0.0.1"
    assert client_ip("", None) == "unknown"


# --- the endpoints ------------------------------------------------------------


def test_the_sixth_login_for_one_account_is_refused(api):
    statuses = [login(api).status_code for _ in range(5)]
    assert 429 not in statuses, statuses
    refused = login(api)
    assert refused.status_code == 429, refused.text
    body = refused.json()
    assert body["error"]["code"] == "rate_limited"
    assert body["error"]["details"]["scope"] == "login:account"
    assert int(refused.headers["retry-after"]) >= 1


def test_a_burst_under_the_limit_still_gets_through(api):
    for _ in range(4):
        assert login(api).status_code != 429
    # The fifth attempt is the last one inside the window and must not be refused.
    assert login(api).status_code != 429


def test_one_address_cannot_try_many_accounts(api):
    statuses = [login(api, email=f"user{n}@example.com", ip="198.51.100.9").status_code for n in range(10)]
    assert 429 not in statuses, statuses
    refused = login(api, email="user99@example.com", ip="198.51.100.9")
    assert refused.status_code == 429
    assert refused.json()["error"]["details"]["scope"] == "login:ip"


def test_another_address_is_not_affected_by_the_first(api):
    # Ten accounts from one address use up that address's window.
    for n in range(10):
        login(api, email=f"burst{n}@example.com", ip="198.51.100.20")
    assert login(api, email="burst0@example.com", ip="198.51.100.20").status_code == 429
    # A different address still gets through, and so does an account it has not used up.
    assert login(api, email="fresh@example.com", ip="203.0.113.44").status_code != 429


def test_registration_is_limited_per_address(api):
    statuses = [register(api, f"new{n}@example.com", ip="192.0.2.5").status_code for n in range(10)]
    assert 429 not in statuses, statuses
    refused = register(api, "new99@example.com", ip="192.0.2.5")
    assert refused.status_code == 429
    assert refused.json()["error"]["details"]["scope"] == "register:ip"


def test_refresh_is_limited_per_address(api):
    statuses = [
        api.post("/api/v1/auth/refresh", json={"refresh_token": "not-a-real-refresh-token-000000"}, headers={"X-Forwarded-For": "192.0.2.9"}).status_code
        for _ in range(30)
    ]
    assert 429 not in statuses, statuses
    refused = api.post("/api/v1/auth/refresh", json={"refresh_token": "not-a-real-refresh-token-000000"}, headers={"X-Forwarded-For": "192.0.2.9"})
    assert refused.status_code == 429
    assert refused.json()["error"]["details"]["scope"] == "refresh:ip"


def test_limiting_can_be_turned_off_by_configuration(monkeypatch):
    monkeypatch.setenv("RATE_LIMIT_ENABLED", "false")
    get_settings.cache_clear()
    try:
        client = TestClient(create_app(), raise_server_exceptions=False)
        statuses = [login(client).status_code for _ in range(8)]
        assert 429 not in statuses, statuses
    finally:
        get_settings.cache_clear()
