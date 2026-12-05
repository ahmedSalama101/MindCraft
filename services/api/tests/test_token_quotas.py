"""Per-principal quotas on the authenticated routes.

The quota is counted per API token, or per user for a session JWT: one token hammering the API
must not spend anyone else's budget. These tests need Postgres because an authenticated request
needs a real user; the api-postgres CI job runs them.
"""
import pytest

from api.core.deps import Principal, _enforce_quota
from api.core.errors import TooManyRequests
from api.core.rate_limit import limiter
from tests.helpers import auth, register

PNG = b"\x89PNG\r\n\x1a\n" + b"\x00" * 64


def test_the_quota_helper_trips_at_the_limit_it_is_given():
    limiter.reset()
    principal = Principal(user=None, scopes=frozenset(), kind="token", quota_key="token:test")
    for _ in range(3):
        _enforce_quota(principal, "api:request", 3, 60)
    with pytest.raises(TooManyRequests) as refused:
        _enforce_quota(principal, "api:request", 3, 60)
    assert refused.value.status_code == 429
    assert refused.value.details["scope"] == "api:request"
    assert int(refused.value.headers["Retry-After"]) >= 1


def test_a_normal_burst_is_served(db_client):
    user = register(db_client, "quota-burst@example.com")
    for _ in range(30):
        response = db_client.get("/api/v1/auth/me", headers=auth(user["access_token"]))
        assert response.status_code == 200, response.text


def test_the_request_quota_trips_at_the_configured_limit(db_client):
    user = register(db_client, "quota-limit@example.com")
    headers = auth(user["access_token"])
    limiter.reset()  # register() made one authenticated call of its own
    for _ in range(120):
        assert db_client.get("/api/v1/auth/me", headers=headers).status_code == 200
    refused = db_client.get("/api/v1/auth/me", headers=headers)
    assert refused.status_code == 429, refused.text
    body = refused.json()
    assert body["error"]["code"] == "rate_limited"
    assert body["error"]["details"]["scope"] == "api:request"
    assert int(refused.headers["retry-after"]) >= 1


def test_one_token_spending_its_quota_does_not_block_another(db_client):
    first = register(db_client, "quota-first@example.com")
    second = register(db_client, "quota-second@example.com")
    limiter.reset()
    for _ in range(120):
        db_client.get("/api/v1/auth/me", headers=auth(first["access_token"]))
    assert db_client.get("/api/v1/auth/me", headers=auth(first["access_token"])).status_code == 429
    assert db_client.get("/api/v1/auth/me", headers=auth(second["access_token"])).status_code == 200


def test_uploads_have_their_own_hourly_quota(db_client, tmp_path, monkeypatch):
    monkeypatch.setenv("STORAGE_DIR", str(tmp_path / "files"))
    user = register(db_client, "quota-upload@example.com")
    headers = auth(user["access_token"])
    limiter.reset()
    note = db_client.post(
        f"/api/v1/workspaces/{user['workspace_id']}/notes",
        json={"title": "With files", "body": "attachments"},
        headers=headers,
    )
    assert note.status_code == 201, note.text
    note_id = note.json()["id"]
    for index in range(20):
        response = db_client.post(
            f"/api/v1/notes/{note_id}/attachments",
            files={"file": (f"file-{index}.png", PNG + bytes([index]), "image/png")},
            headers=headers,
        )
        assert response.status_code == 201, response.text
    refused = db_client.post(
        f"/api/v1/notes/{note_id}/attachments",
        files={"file": ("over.png", PNG + b"over", "image/png")},
        headers=headers,
    )
    assert refused.status_code == 429, refused.text
    assert refused.json()["error"]["details"]["scope"] == "api:upload"
