"""Test fixtures. The database is deliberately unreachable so health behaviour is deterministic."""
import os

os.environ.setdefault("DATABASE_URL", "postgresql+psycopg://mindcraft:mindcraft@127.0.0.1:1/mindcraft")
os.environ.setdefault("ENVIRONMENT", "test")

import pytest
from fastapi.testclient import TestClient

from api.main import create_app


@pytest.fixture(scope="session")
def client() -> TestClient:
    return TestClient(create_app())
