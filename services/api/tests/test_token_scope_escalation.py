"""B5: an API token can create tokens, but never with more scope than it holds."""
from __future__ import annotations

from tests.helpers import auth, register


def _mint(client, bearer, scopes):
    return client.post("/api/v1/tokens", json={"name": "child", "scopes": scopes}, headers={"Authorization": f"Bearer {bearer}"})


def _token(client, user, scopes):
    response = client.post("/api/v1/tokens", json={"name": "parent", "scopes": scopes}, headers=auth(user["access_token"]))
    assert response.status_code == 201, response.text
    return response.json()["token"]


def test_a_read_token_cannot_mint_an_admin_token(db_client):
    user = register(db_client, "escalate@example.com")
    read_token = _token(db_client, user, ["read"])
    for scopes in (["admin"], ["write"], ["read", "admin"]):
        refused = _mint(db_client, read_token, scopes)
        assert refused.status_code == 403, (scopes, refused.text)
    listed = db_client.get("/api/v1/tokens", headers=auth(user["access_token"])).json()
    assert [item["name"] for item in listed] == ["parent"]


def test_a_token_can_mint_a_narrower_or_equal_token(db_client):
    user = register(db_client, "narrow@example.com")
    write_token = _token(db_client, user, ["read", "write"])
    assert _mint(db_client, write_token, ["read"]).status_code == 201
    assert _mint(db_client, write_token, ["read", "write"]).status_code == 201


def test_a_signed_in_session_can_still_mint_any_scope(db_client):
    user = register(db_client, "session-admin@example.com")
    assert _token(db_client, user, ["admin"])
