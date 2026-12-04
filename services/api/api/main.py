"""Application factory. Routers are mounted under /api/v1 as the contract requires."""
from fastapi import FastAPI, Request
from fastapi.middleware.cors import CORSMiddleware

from api.core.config import assert_safe_cors, get_settings
from api.core.errors import install_error_handlers
from api.core.headers import SecurityHeadersMiddleware
from api.core.logging import configure_logging
from api.routers import attachments, auth, backup, health, notes, search, tags, tokens, workspaces

API_PREFIX = "/api/v1"


def create_app() -> FastAPI:
    settings = get_settings()
    configure_logging(settings.log_level)
    assert_safe_cors(settings)

    app = FastAPI(
        title=settings.app_name,
        version="0.3.0",
        description="MindCraft knowledge API. See docs/API_REFERENCE.md for the contract.",
        docs_url="/docs",
        openapi_url="/openapi.json",
    )
    install_error_handlers(app)
    app.include_router(health.router, prefix=API_PREFIX, tags=["health"])
    app.include_router(health.root_router, tags=["health"])
    app.include_router(auth.router, prefix=API_PREFIX, tags=["auth"])
    app.include_router(tokens.router, prefix=API_PREFIX, tags=["tokens"])
    app.include_router(workspaces.router, prefix=API_PREFIX, tags=["workspaces"])
    app.include_router(notes.router, prefix=API_PREFIX, tags=["notes"])
    app.include_router(tags.router, prefix=API_PREFIX, tags=["tags"])
    app.include_router(search.router, prefix=API_PREFIX, tags=["search"])
    app.include_router(attachments.router, prefix=API_PREFIX, tags=["attachments"])
    app.include_router(backup.router, prefix=API_PREFIX, tags=["backup"])

    @app.middleware("http")
    async def request_id(request: Request, call_next):
        request_id = request.headers.get("X-Request-ID", "")
        response = await call_next(request)
        if request_id:
            response.headers["X-Request-ID"] = request_id
        return response

    # Order matters: middleware added later wraps the ones added before it. CORS sits outside the
    # request id middleware so a preflight is answered before anything else runs, and the security
    # headers sit outermost so they land on every response, including refusals and 404s.
    origins = settings.cors_origin_list()
    if origins:
        app.add_middleware(
            CORSMiddleware,
            allow_origins=origins,
            allow_credentials=True,
            allow_methods=["GET", "POST", "PATCH", "DELETE", "OPTIONS"],
            allow_headers=["Authorization", "Content-Type", "X-Request-ID"],
            expose_headers=["X-Request-ID", "Retry-After"],
            max_age=600,
        )
    app.add_middleware(SecurityHeadersMiddleware, trust_proxy_headers=settings.trust_proxy_headers)

    return app


app = create_app()
