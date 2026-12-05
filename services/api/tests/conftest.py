"""Test fixtures.

Most tests run with no database at all: health and error handling must behave the same whether
or not Postgres answers. Tests that need real SQL use db_client / db_engine, which skip when no
PostgreSQL server is reachable (the api-postgres CI job always has one).
"""
import os

os.environ.setdefault("DATABASE_URL", "postgresql+psycopg://mindcraft:mindcraft@127.0.0.1:1/mindcraft")
os.environ.setdefault("ENVIRONMENT", "test")

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import create_engine, text
from sqlalchemy.orm import sessionmaker

from api.db.base import get_session
from api.main import create_app

TABLES = (
    "tag_corrections, orphaned_files, note_collections, collections, refresh_tokens, api_tokens, note_tags, links, tags, "
    "notes, attachments, audit_logs, memberships, workspaces, users"
)


@pytest.fixture(autouse=True)
def _reset_rate_limits():
    """Every test starts with empty counters, so one test's attempts cannot trip another's."""
    from api.core.rate_limit import limiter

    limiter.reset()
    yield
    limiter.reset()


@pytest.fixture(scope="session")
def client() -> TestClient:
    return TestClient(create_app())


@pytest.fixture(scope="session")
def db_engine():
    url = os.environ["DATABASE_URL"]
    engine = create_engine(url, pool_pre_ping=True, future=True)
    try:
        with engine.connect() as connection:
            connection.execute(text("select 1"))
    except Exception:
        pytest.skip("no PostgreSQL server reachable; the api-postgres CI job runs these tests")
    import api.db.models  # noqa: F401  (registers tables on Base.metadata)
    from api.db.base import Base

    Base.metadata.create_all(engine)
    yield engine
    engine.dispose()


@pytest.fixture
def db_client(db_engine):
    TestingSession = sessionmaker(bind=db_engine, autoflush=False, expire_on_commit=False, future=True)
    with db_engine.begin() as connection:
        connection.execute(text(f"truncate table {TABLES} cascade"))

    app = create_app()

    def override():
        session = TestingSession()
        try:
            yield session
        finally:
            session.close()

    app.dependency_overrides[get_session] = override
    with TestClient(app) as test_client:
        yield test_client
    app.dependency_overrides.clear()
