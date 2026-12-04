"""Health contract: /health always answers with detail, /ready is the container gate.

The "no database" cases are made deterministic by pointing the health check at a closed port,
so they behave the same on a laptop with no Postgres and in the CI job that has one.
"""
import pytest
from sqlalchemy import create_engine
from sqlalchemy.orm import sessionmaker

from api.routers import health

UNREACHABLE = "postgresql+psycopg://mindcraft:mindcraft@127.0.0.1:1/mindcraft"


@pytest.fixture
def no_database(monkeypatch):
    engine = create_engine(UNREACHABLE, pool_pre_ping=False)
    monkeypatch.setattr(health, "SessionLocal", sessionmaker(bind=engine))
    yield
    engine.dispose()


def test_health_reports_degraded_without_database(client, no_database):
    response = client.get("/api/v1/health")
    assert response.status_code == 200
    body = response.json()
    assert body["status"] == "degraded"
    assert body["database"] is False
    assert body["migration"] is None


def test_ready_is_503_without_database(client, no_database):
    response = client.get("/api/v1/ready")
    assert response.status_code == 503
    assert response.json()["status"] == "not_ready"


def test_ready_is_200_with_a_live_database(client, db_engine):
    response = client.get("/api/v1/ready")
    assert response.status_code == 200
    body = response.json()
    assert body["database"] is True
    assert body["migration"]


def test_root_health_alias(client, no_database):
    assert client.get("/health").status_code == 200


def test_request_id_is_echoed(client):
    response = client.get("/api/v1/health", headers={"X-Request-ID": "abc-123"})
    assert response.headers.get("X-Request-ID") == "abc-123"
