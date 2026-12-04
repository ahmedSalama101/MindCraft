"""Health endpoints.

`/health` always answers 200 with details, so a client can show what is wrong.
`/ready` answers 503 when the database or migrations are not usable, for container health checks.
"""
from fastapi import APIRouter
from fastapi.responses import JSONResponse
from sqlalchemy import text

from api.db.base import SessionLocal

router = APIRouter()
root_router = APIRouter()


def _database_status() -> tuple[bool, str | None]:
    """Returns (reachable, migration_version). Never raises."""
    try:
        with SessionLocal() as session:
            session.execute(text("select 1"))
            try:
                version = session.execute(text("select version_num from alembic_version")).scalar()
            except Exception:
                version = None
        return True, version
    except Exception:
        return False, None


@router.get("/health")
def health() -> dict:
    database, migration = _database_status()
    return {
        "status": "ok" if database else "degraded",
        "database": database,
        "migration": migration,
    }


@router.get("/ready")
def ready() -> JSONResponse:
    database, migration = _database_status()
    ok = database and migration is not None
    body = {"status": "ready" if ok else "not_ready", "database": database, "migration": migration}
    return JSONResponse(status_code=200 if ok else 503, content=body)


@root_router.get("/health")
def root_health() -> dict:
    return health()
