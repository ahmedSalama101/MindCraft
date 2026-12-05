"""Rate limiting for the endpoints an attacker can hammer: register, login, refresh.

This limiter lives in the process. One free Render instance runs one process, so a dict here
is honest for now: it stops a brute-force loop against one account and a flood of signups from
one address. Two consequences, both real:

* it resets on every restart or redeploy, so an attacker who waits for a deploy gets a clean slate;
* each instance counts separately, so running more than one instance multiplies every limit.

If the API ever scales past one instance, or a restart mid-attack matters, this has to move to a
shared store (Redis or Postgres) behind the same `hit()` call.
"""
from __future__ import annotations

import threading
import time
from collections import deque

MAX_TRACKED_KEYS = 10_000


class RateLimiter:
    """Fixed-window counters per key, kept in memory."""

    def __init__(self) -> None:
        self._events: dict[str, deque[float]] = {}
        self._lock = threading.Lock()

    def hit(self, key: str, limit: int, window_seconds: int) -> float:
        """Record one hit against `key`.

        Returns 0.0 when the hit is allowed, otherwise the seconds to wait before trying again.
        A refused hit is not recorded, so a client that keeps hammering does not extend its own
        window indefinitely.
        """
        if limit <= 0:
            return 0.0
        now = time.monotonic()
        with self._lock:
            bucket = self._events.get(key)
            if bucket is None:
                if len(self._events) >= MAX_TRACKED_KEYS:
                    self._evict(now)
                bucket = self._events[key] = deque()
            cutoff = now - window_seconds
            while bucket and bucket[0] <= cutoff:
                bucket.popleft()
            if len(bucket) >= limit:
                return max(0.001, bucket[0] + window_seconds - now)
            bucket.append(now)
            return 0.0

    def _evict(self, now: float) -> None:
        """Drop buckets whose newest hit is older than any window we use. Keeps memory bounded."""
        stale = [key for key, bucket in self._events.items() if not bucket or bucket[-1] <= now - 3600]
        for key in stale:
            del self._events[key]

    def reset(self) -> None:
        """Tests only: forget every counter."""
        with self._lock:
            self._events.clear()


limiter = RateLimiter()


def client_ip(headers_forwarded_for: str | None, peer: str | None) -> str:
    """The client address as Render sees it.

    Render terminates TLS at its proxy, so the peer address is the proxy. `X-Forwarded-For` is
    the only place the real client appears; the leftmost entry is the original client. That
    header is client-controlled if the container is ever reachable directly, so the container
    must stay behind the proxy (it does: the service is only exposed through Render).
    """
    if headers_forwarded_for:
        first = headers_forwarded_for.split(",")[0].strip()
        if first:
            return first
    return peer or "unknown"
