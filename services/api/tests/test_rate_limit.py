"""Rate limiting and lockout on the auth endpoints.

The limiter itself is tested with a clock the test drives, so the window and lockout behaviour is
proven without sleeping. The endpoint tests need a real database (db_client) and switch the limits
on for the duration of the test, because the rest of the suite runs with them off.
"""
from __future__ import annotations

import pytest

from api.core.config import get_settings
from api.core.rate_limit import RateLimiter, get_limiter
from tests.helpers import PASSWORD, register

WRONG = "definitely not the password"


class Clock:
    """A clock the test moves by hand."""

    def __init__(self) -> None:
        self.now = 1000.0

    def __call__(self) -> float:
        return self.now

    def advance(self, seconds: float) -> None:
        self.now += seconds


def test_hit_allows_up_to_the_limit_then_refuses():
    limiter = RateLimiter(clock=Clock())
    decisions = [limiter.hit("key", limit=3, window=60) for _ in range(3)]
    assert [d.allowed for d in decisions] == [True, True, True]
    refused = limiter.hit("key", limit=3, window=60)
    assert refused.allowed is False
    assert refused.retry_after == 60


def test_the_window_slides_so_the_limit_resets():
    clock = Clock()
    limiter = RateLimiter(clock=clock)
    for _ in range(3):
        limiter.hit("key", limit=3, window=60)
    assert limiter.hit("key", limit=3, window=60).allowed is False
    clock.advance(61)
    assert limiter.hit("key", limit=3, window=60).allowed is True


def test_failure_locks_the_key_once_the_limit_is_reached():
    clock = Clock()
    limiter = RateLimiter(clock=clock)
    assert limiter.failure("pair", limit=3, window=300, lockout_seconds=900).allowed is True
    assert limiter.failure("pair", limit=3, window=300, lockout_seconds=900).allowed is True
    locked = limiter.failure("pair", limit=3, window=300, lockout_seconds=900)
    assert locked.allowed is False
    assert locked.retry_after == 900
    assert limiter.locked_for("pair") == 900
    assert limiter.hit("pair", limit=10, window=300).allowed is False


def test_the_lock_expires_and_the_key_works_again():
    clock = Clock()
    limiter = RateLimiter(clock=clock)
    for _ in range(2):
        limiter.failure("pair", limit=2, window=300, lockout_seconds=60)
    assert limiter.locked_for("pair") == 60
    clock.advance(61)
    assert limiter.locked_for("pair") == 0
    assert limiter.hit("pair", limit=5, window=300).allowed is True


def test_a_successful_clear_forgets_the_failures():
    limiter = RateLimiter(clock=Clock())
    limiter.failure("pair", limit=3, window=300, lockout_seconds=900)
    limiter.failure("pair", limit=3, window=300, lockout_seconds=900)
    limiter.clear_key("pair")
    # the count starts from zero again, so two more failures do not lock
    assert limiter.failure("pair", limit=3, window=300, lockout_seconds=900).allowed is True
    assert limiter.failure("pair", limit=3, window=300, lockout_seconds=900).allowed is True
    assert limiter.locked_for("pair") == 0


def test_keys_do_not_affect_each_other():
    limiter = RateLimiter(clock=Clock())
    for _ in range(3):
        limiter.failure("account:one", limit=3, window=300, lockout_seconds=900)
    assert limiter.locked_for("account:one") > 0
    assert limiter.locked_for("account:two") == 0
    assert limiter.hit("account:two", limit=1, window=300).allowed is True


@pytest.fixture
def auth_limits(monkeypatch):
    """Turn the limits on with small numbers so a test can reach them quickly."""
    for key, value in {
        "RATE_LIMIT_ENABLED": "true",
        "AUTH_RATE_WINDOW_SECONDS": "300",
        "LOGIN_IP_LIMIT": "100",
        "LOGIN_ACCOUNT_FAILURE_LIMIT": "3",
        "LOGIN_LOCKOUT_SECONDS": "600",
        "REGISTER_IP_LIMIT": "100",
        "TRUST_PROXY_HEADERS": "false",
    }.items():
        monkeypatch.setenv(key, value)
    get_settings.cache_clear()
    get_limiter().clear()
    yield get_settings()
    get_limiter().clear()
    get_settings.cache_clear()


@pytest.fixture
def proxy_addresses(monkeypatch):
    """Count the X-Forwarded-For address, so a test can act as two different callers."""
    monkeypatch.setenv("TRUST_PROXY_HEADERS", "true")
    get_settings.cache_clear()
    yield
    get_settings.cache_clear()


def login(client, email, password, headers=None):
    return client.post("/api/v1/auth/login", json={"email": email, "password": password}, headers=headers or {})


def test_wrong_passwords_lock_the_account_and_address_pair(db_client, auth_limits):
    register(db_client, "locked@example.com")
    first = login(db_client, "locked@example.com", WRONG)
    second = login(db_client, "locked@example.com", WRONG)
    third = login(db_client, "locked@example.com", WRONG)
    assert [first.status_code, second.status_code] == [401, 401]
    assert third.status_code == 429
    assert third.json()["error"]["code"] == "rate_limited"
    assert int(third.headers["Retry-After"]) > 0
    # even the right password is refused while the lock is on
    assert login(db_client, "locked@example.com", PASSWORD).status_code == 429


def test_a_lock_says_nothing_about_whether_the_account_exists(db_client, auth_limits):
    register(db_client, "exists@example.com")
    known = [login(db_client, "exists@example.com", WRONG) for _ in range(3)]
    unknown = [login(db_client, "missing@example.com", WRONG) for _ in range(3)]
    assert [r.status_code for r in known] == [r.status_code for r in unknown] == [401, 401, 429]
    assert [r.json()["error"]["message"] for r in known] == [r.json()["error"]["message"] for r in unknown]


def test_another_address_cannot_lock_a_user_out(db_client, auth_limits, proxy_addresses):
    register(db_client, "victim@example.com")
    attacker = {"X-Forwarded-For": "203.0.113.9"}
    attempts = [login(db_client, "victim@example.com", WRONG, headers=attacker) for _ in range(3)]
    assert [r.status_code for r in attempts] == [401, 401, 429]
    # the same account from the user's own address still signs in
    owner = login(db_client, "victim@example.com", PASSWORD, headers={"X-Forwarded-For": "198.51.100.7"})
    assert owner.status_code == 200
    assert owner.json()["access_token"]


def test_a_successful_login_resets_the_failure_count(db_client, auth_limits):
    register(db_client, "reset@example.com")
    assert login(db_client, "reset@example.com", WRONG).status_code == 401
    assert login(db_client, "reset@example.com", WRONG).status_code == 401
    assert login(db_client, "reset@example.com", PASSWORD).status_code == 200
    # two more failures are counted from zero, so neither of them trips the limit of three
    assert login(db_client, "reset@example.com", WRONG).status_code == 401
    assert login(db_client, "reset@example.com", WRONG).status_code == 401


def test_register_is_limited_per_address(db_client, auth_limits, monkeypatch):
    monkeypatch.setenv("REGISTER_IP_LIMIT", "2")
    get_settings.cache_clear()
    first = register(db_client, "first@example.com")
    second = register(db_client, "second@example.com")
    third = db_client.post(
        "/api/v1/auth/register",
        json={"email": "third@example.com", "password": PASSWORD, "workspace_name": "Third"},
    )
    assert first["email"] == "first@example.com"
    assert second["email"] == "second@example.com"
    assert third.status_code == 429
    assert third.json()["error"]["code"] == "rate_limited"
    assert int(third.headers["Retry-After"]) > 0


def test_the_login_request_limit_trips_before_the_password_is_checked(db_client, auth_limits, monkeypatch):
    monkeypatch.setenv("LOGIN_IP_LIMIT", "2")
    get_settings.cache_clear()
    register(db_client, "burst@example.com")
    assert login(db_client, "burst@example.com", WRONG).status_code == 401
    assert login(db_client, "burst@example.com", WRONG).status_code == 401
    refused = login(db_client, "burst@example.com", PASSWORD)
    assert refused.status_code == 429
    assert 0 < int(refused.headers["Retry-After"]) <= 300


def test_limits_can_be_switched_off(db_client, monkeypatch):
    monkeypatch.setenv("RATE_LIMIT_ENABLED", "false")
    monkeypatch.setenv("LOGIN_ACCOUNT_FAILURE_LIMIT", "1")
    get_settings.cache_clear()
    get_limiter().clear()
    register(db_client, "off@example.com")
    statuses = [login(db_client, "off@example.com", WRONG).status_code for _ in range(5)]
    assert statuses == [401, 401, 401, 401, 401]
    get_limiter().clear()
    get_settings.cache_clear()
