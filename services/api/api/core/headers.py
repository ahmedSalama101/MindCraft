"""Security headers for every response.

These are set on the way out by one ASGI middleware, so they also cover error responses, 404s and
rate-limit refusals. They do not touch the body: the API keeps answering JSON exactly as before.

HSTS is only sent when the request arrived over HTTPS, either directly or through a proxy the
operator trusts (`TRUST_PROXY_HEADERS=true` plus `X-Forwarded-Proto: https`). Sending it over plain
HTTP would pin a scheme the caller never used.
"""
from __future__ import annotations

from starlette.datastructures import MutableHeaders
from starlette.types import ASGIApp, Message, Receive, Scope, Send

CONTENT_SECURITY_POLICY = "frame-ancestors 'none'; base-uri 'none'; object-src 'none'"
PERMISSIONS_POLICY = (
    "accelerometer=(), camera=(), geolocation=(), gyroscope=(), microphone=(), payment=(), usb=()"
)
HSTS = "max-age=31536000; includeSubDomains"


def _is_https(scope: Scope, trust_proxy_headers: bool) -> bool:
    if scope.get("scheme") == "https":
        return True
    if not trust_proxy_headers:
        return False
    for name, value in scope.get("headers") or ():
        if name == b"x-forwarded-proto":
            return value.decode("latin-1").split(",")[0].strip().lower() == "https"
    return False


class SecurityHeadersMiddleware:
    """Adds the browser-facing security headers to every HTTP response."""

    def __init__(self, app: ASGIApp, *, trust_proxy_headers: bool = False) -> None:
        self.app = app
        self.trust_proxy_headers = trust_proxy_headers

    async def __call__(self, scope: Scope, receive: Receive, send: Send) -> None:
        if scope["type"] != "http":
            await self.app(scope, receive, send)
            return

        secure = _is_https(scope, self.trust_proxy_headers)

        async def send_with_headers(message: Message) -> None:
            if message["type"] == "http.response.start":
                headers = MutableHeaders(scope=message)
                headers.setdefault("X-Content-Type-Options", "nosniff")
                headers.setdefault("X-Frame-Options", "DENY")
                headers.setdefault("Referrer-Policy", "no-referrer")
                headers.setdefault("Permissions-Policy", PERMISSIONS_POLICY)
                headers.setdefault("Content-Security-Policy", CONTENT_SECURITY_POLICY)
                if secure:
                    headers.setdefault("Strict-Transport-Security", HSTS)
            await send(message)

        await self.app(scope, receive, send_with_headers)
