"""CORS and the browser-facing security headers.

The PWA is served from Vercel and calls this API from another origin, so the allowed origins
are configuration (`CORS_ALLOWED_ORIGINS`), never a list baked into the source. The default is
the production site plus the two localhost ports a developer runs the PWA on.

Tokens travel in the `Authorization` header, not in cookies, so credentials are not allowed:
`allow_credentials=False` keeps a browser from attaching cookies to a cross-origin call and
keeps the allowed-origin list the only way in.
"""
from __future__ import annotations

from fastapi import FastAPI, Request
from fastapi.middleware.cors import CORSMiddleware

from api.core.config import Settings

ALLOWED_METHODS = ["GET", "POST", "PATCH", "DELETE", "OPTIONS"]
ALLOWED_HEADERS = ["Authorization", "Content-Type", "If-Match", "X-Request-ID"]
EXPOSED_HEADERS = ["X-Request-ID", "ETag"]
PREFLIGHT_MAX_AGE_SECONDS = 600

HSTS_VALUE = "max-age=63072000; includeSubDomains"


def install_cors(app: FastAPI, settings: Settings) -> None:
    app.add_middleware(
        CORSMiddleware,
        allow_origins=settings.allowed_origins(),
        allow_credentials=False,
        allow_methods=ALLOWED_METHODS,
        allow_headers=ALLOWED_HEADERS,
        expose_headers=EXPOSED_HEADERS,
        max_age=PREFLIGHT_MAX_AGE_SECONDS,
    )


def _is_https(request: Request) -> bool:
    """Render terminates TLS in front of the container, so trust the forwarded proto too."""
    if request.url.scheme == "https":
        return True
    forwarded = request.headers.get("x-forwarded-proto", "")
    return forwarded.split(",")[0].strip().lower() == "https"


def install_security_headers(app: FastAPI, settings: Settings) -> None:
    @app.middleware("http")
    async def security_headers(request: Request, call_next):
        response = await call_next(request)
        headers = response.headers
        headers.setdefault("X-Content-Type-Options", "nosniff")
        headers.setdefault("Referrer-Policy", "no-referrer")
        headers.setdefault("X-Frame-Options", "DENY")
        headers.setdefault("Permissions-Policy", "camera=(), microphone=(), geolocation=()")
        # Everything here is someone's notes. A route that sets its own Cache-Control
        # (attachment bytes are immutable by content hash) keeps it.
        if "Cache-Control" not in headers:
            headers["Cache-Control"] = "no-store"
        if settings.is_production() and _is_https(request):
            headers.setdefault("Strict-Transport-Security", HSTS_VALUE)
        return response
