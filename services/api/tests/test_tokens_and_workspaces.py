"""S3.2 API tokens with scopes, S3.3 workspace authorization."""
from __future__ import annotations

from datetime import UTC

from tests.helpers import auth, register


def test_api_token_is_shown_once_and_stored_hashed(db_client, db_engine):
    body = register(db_client, "tok@example.com")
    created = db_client.post(
        "/api/v1/tokens", json={"name": "cli", "scopes": ["read"]}, headers=auth(body["access_token"])
    )
    assert created.status_code == 201, created.text
    plaintext = created.json()["token"]
    assert plaintext.startswith("mc_")
    listed = db_client.get("/api/v1/tokens", headers=auth(body["access_token"]))
    assert listed.status_code == 200
    assert len(listed.json()) == 1
    assert "token" not in listed.json()[0]
    assert plaintext not in listed.text

    from sqlalchemy import text

    with db_engine.connect() as connection:
        stored = connection.execute(text("select token_hash from api_tokens")).scalar_one()
    assert stored != plaintext and len(stored) == 64


def test_read_token_cannot_write_and_write_token_can(db_client):
    body = register(db_client, "scope@example.com")
    read_only = db_client.post(
        "/api/v1/tokens", json={"name": "reader", "scopes": ["read"]}, headers=auth(body["access_token"])
    ).json()["token"]
    writer = db_client.post(
        "/api/v1/tokens", json={"name": "writer", "scopes": ["read", "write"]}, headers=auth(body["access_token"])
    ).json()["token"]
    workspace_id = body["workspace_id"]

    assert db_client.get(f"/api/v1/workspaces/{workspace_id}", headers=auth(read_only)).status_code == 200
    blocked = db_client.patch(
        f"/api/v1/workspaces/{workspace_id}", json={"name": "Renamed"}, headers=auth(read_only)
    )
    assert blocked.status_code == 403
    assert blocked.json()["error"]["code"] == "forbidden"

    allowed = db_client.patch(f"/api/v1/workspaces/{workspace_id}", json={"name": "Renamed"}, headers=auth(writer))
    assert allowed.status_code == 200
    assert allowed.json()["name"] == "Renamed"


def test_revoked_token_stops_working_immediately(db_client):
    body = register(db_client, "revoke@example.com")
    created = db_client.post(
        "/api/v1/tokens", json={"name": "temp", "scopes": ["read"]}, headers=auth(body["access_token"])
    ).json()
    assert db_client.get("/api/v1/workspaces", headers=auth(created["token"])).status_code == 200
    assert db_client.delete(f"/api/v1/tokens/{created['id']}", headers=auth(body["access_token"])).status_code == 204
    assert db_client.get("/api/v1/workspaces", headers=auth(created["token"])).status_code == 401


def test_expired_token_is_rejected(db_client, db_engine):
    from datetime import datetime, timedelta

    from sqlalchemy import text

    body = register(db_client, "expire@example.com")
    created = db_client.post(
        "/api/v1/tokens", json={"name": "old", "scopes": ["read"]}, headers=auth(body["access_token"])
    ).json()
    with db_engine.begin() as connection:
        connection.execute(
            text("update api_tokens set expires_at = :when where id = :id"),
            {"when": datetime.now(UTC) - timedelta(minutes=1), "id": created["id"]},
        )
    assert db_client.get("/api/v1/workspaces", headers=auth(created["token"])).status_code == 401


def test_another_users_workspace_is_403_for_read_write_and_delete(db_client):
    alice = register(db_client, "alice@example.com")
    bob = register(db_client, "bob@example.com")
    wid = alice["workspace_id"]

    assert db_client.get(f"/api/v1/workspaces/{wid}", headers=auth(bob["access_token"])).status_code == 403
    assert (
        db_client.patch(
            f"/api/v1/workspaces/{wid}", json={"name": "Stolen"}, headers=auth(bob["access_token"])
        ).status_code
        == 403
    )
    assert db_client.delete(f"/api/v1/workspaces/{wid}", headers=auth(bob["access_token"])).status_code == 403
    still = db_client.get(f"/api/v1/workspaces/{wid}", headers=auth(alice["access_token"]))
    assert still.status_code == 200 and still.json()["name"] == "Personal"


def test_list_only_returns_own_workspaces(db_client):
    register(db_client, "list-a@example.com", "Alpha")
    bob = register(db_client, "list-b@example.com", "Beta")
    listed = db_client.get("/api/v1/workspaces", headers=auth(bob["access_token"]))
    assert [w["name"] for w in listed.json()] == ["Beta"]


def test_owner_delete_is_soft_and_then_hidden(db_client):
    body = register(db_client, "delete@example.com")
    wid = body["workspace_id"]
    assert db_client.delete(f"/api/v1/workspaces/{wid}", headers=auth(body["access_token"])).status_code == 204
    assert db_client.get(f"/api/v1/workspaces/{wid}", headers=auth(body["access_token"])).status_code == 404
    assert db_client.get("/api/v1/workspaces", headers=auth(body["access_token"])).json() == []


def test_workspace_detail_reports_counts(db_client):
    body = register(db_client, "counts@example.com")
    detail = db_client.get(f"/api/v1/workspaces/{body['workspace_id']}", headers=auth(body["access_token"]))
    assert detail.status_code == 200
    assert detail.json()["counts"] == {"notes": 0, "tags": 0, "attachments": 0, "members": 1}
