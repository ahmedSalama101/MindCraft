"""Application factory. Routers are mounted under /api/v1 as the contract requires."""
from fastapi import FastAPI, Request
from fastapi.responses import JSONResponse

from api.core.config import get_settings
from api.core.errors import install_error_handlers
from api.core.logging import configure_logging
from api.routers import health

API_PREFIX = "/api/v1"


def create_app() -> FastAPI:
    settings = get_settings()
    configure_logging(settings.log_level)

    app = FastAPI(
        title=settings.app_name,
        version="0.1.0",
        description="MindCraft knowledge API. See docs/API_REFERENCE.md for the contract.",
        docs_url="/docs",
        openapi_url="/openapi.json",
    )
    install_error_handlers(app)
    app.include_router(health.router, prefix=API_PREFIX, tags=["health"])
    app.include_router(health.root_router, tags=["health"])

    @app.middleware("http")
    async def request_id(request: Request, call_next):
        request_id = request.headers.get("X-Request-ID", "")
        response = await call_next(request)
        if request_id:
            response.headers["X-Request-ID"] = request_id
        return response

    return app


app = create_app()
