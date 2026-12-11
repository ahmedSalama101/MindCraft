"""Application factory. Routers are mounted under /api/v1 as the contract requires."""
from fastapi import FastAPI, Request

from api.core.config import get_settings
from api.core.errors import install_error_handlers
from api.core.http_security import install_cors, install_security_headers
from api.core.logging import configure_logging
from api.routers import (
    attachments,
    audit,
    auth,
    backup,
    collections,
    health,
    notes,
    search,
    sync,
    tags,
    tokens,
    workspaces,
)

API_PREFIX = "/api/v1"


def create_app() -> FastAPI:
    settings = get_settings()
    configure_logging(settings.log_level)

    app = FastAPI(
        title=settings.app_name,
        version="0.2.0",
        description="MindCraft knowledge API. See docs/API_REFERENCE.md for the contract.",
        docs_url="/docs",
        openapi_url="/openapi.json",
    )
    install_error_handlers(app)
    # CORS first so a preflight is answered before routing, then the headers every
    # response carries, including the error responses.
    install_cors(app, settings)
    install_security_headers(app, settings)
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
    app.include_router(audit.router, prefix=API_PREFIX, tags=["audit"])
    app.include_router(collections.router, prefix=API_PREFIX, tags=["collections"])
    app.include_router(sync.router, prefix=API_PREFIX, tags=["sync"])

    @app.middleware("http")
    async def request_id(request: Request, call_next):
        request_id = request.headers.get("X-Request-ID", "")
        response = await call_next(request)
        if request_id:
            response.headers["X-Request-ID"] = request_id
        return response

    return app


app = create_app()
