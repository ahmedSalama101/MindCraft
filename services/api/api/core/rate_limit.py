"""Rate limiting and temporary lockout for the auth endpoints.

Two kinds of counter, both in this process:

* a sliding window of requests per client address, which stops one caller from hammering login or
  register;
* a failure counter per client address and account, which turns into a temporary lockout after
  repeated wrong passwords.

The lockout is keyed by client and account together, not by account alone. Keying it by account
alone would let anyone lock any user out of their own account by failing a few logins, so the
counter follows the caller: an attacker from one address cannot stop the real user signing in from
another. A locked pair answers 429 with `Retry-After` before the account is looked up, so a lock
says nothing about whether the account exists.

Counters live in this process, which is enough for the single API container MindCraft runs today.
A deployment with several workers needs a shared store behind the same interface.
"""
from __future__ import annotations

import threading
import time
from dataclasses import dataclass

from fastapi import Request

from api.core.config import Settings


@dataclass(frozen=True)
class Decision:
    """The answer to one counted event: allowed now, or how long to wait."""

    allowed: bool
    retry_after: int = 0


class RateLimiter:
    """Sliding-window counters and temporary lockouts, keyed by an arbitrary string."""

    def __init__(self, clock=time.monotonic) -> None:
        self._clock = clock
        self._guard = threading.Lock()
        self._events: dict[str, list[float]] = {}
        self._locked_until: dict[str, float] = {}

    def _prune(self, key: str, window: float, now: float) -> list[float]:
        events = [moment for moment in self._events.get(key, ()) if now - moment < window]
        if events:
            self._events[key] = events
        else:
            self._events.pop(key, None)
        return events

    def locked_for(self, key: str) -> int:
        """Seconds left on a lockout for this key, 0 when it is not locked."""
        with self._guard:
            until = self._locked_until.get(key)
            if until is None:
                return 0
            remaining = until - self._clock()
            if remaining <= 0:
                self._locked_until.pop(key, None)
                return 0
            return max(1, int(round(remaining)))

    def hit(self, key: str, limit: int, window: int) -> Decision:
        """Count one request. Refuses when the key is locked or the window is full."""
        with self._guard:
            now = self._clock()
            until = self._locked_until.get(key)
            if until is not None:
                if until > now:
                    return Decision(False, max(1, int(round(until - now))))
                self._locked_until.pop(key, None)
            events = self._prune(key, window, now)
            if len(events) >= limit:
                return Decision(False, max(1, int(round(window - (now - events[0])))))
            events.append(now)
            self._events[key] = events
            return Decision(True)

    def failure(self, key: str, limit: int, window: int, lockout_seconds: int) -> Decision:
        """Count one failed attempt. Reaching the limit locks the key for the lockout duration."""
        with self._guard:
            now = self._clock()
            events = self._prune(key, window, now)
            events.append(now)
            self._events[key] = events
            if len(events) >= limit:
                self._events.pop(key, None)
                self._locked_until[key] = now + lockout_seconds
                return Decision(False, max(1, lockout_seconds))
            return Decision(True)

    def clear_key(self, key: str) -> None:
        with self._guard:
            self._events.pop(key, None)
            self._locked_until.pop(key, None)

    def clear(self) -> None:
        with self._guard:
            self._events.clear()
            self._locked_until.clear()


_LIMITER = RateLimiter()


def get_limiter() -> RateLimiter:
    return _LIMITER


def client_address(request: Request, settings: Settings) -> str:
    """The address to count against.

    `X-Forwarded-For` is only read when the operator says a proxy they control sets it; otherwise a
    caller could pick their own bucket by sending the header.
    """
    if settings.trust_proxy_headers:
        forwarded = request.headers.get("x-forwarded-for", "")
        first = forwarded.split(",")[0].strip()
        if first:
            return first
    client = request.client
    return client.host if client is not None else "unknown"


def login_keys(request: Request, email: str, settings: Settings) -> tuple[str, str]:
    """The request counter key and the failure counter key for one login attempt."""
    address = client_address(request, settings)
    return f"login:request:{address}", f"login:account:{address}:{email}"
