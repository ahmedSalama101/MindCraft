"""An API token can never hold more than the token that made it (audit finding).

A token needs the admin scope to create, list or revoke tokens. A session JWT is the user acting
directly and keeps that ability without any scope juggling.
"""
from __future__ import annotations

from tests.helpers import auth, register


def make_token(client, token, scopes, name="token"):
    response = client.post("/api/v1/tokens", json={"name": name, "scopes": scopes}, headers=auth(token))
    return response


def test_a_read_token_cannot_create_an_admin_token(db_client):
    body = register(db_client, "escalate@example.com")
    read = make_token(db_client, body["access_token"], ["read"], "reader").json()["token"]
    attempt = make_token(db_client, read, ["admin"], "sneaky")
    assert attempt.status_code == 403
    assert attempt.json()["error"]["code"] == "forbidden"


def test_a_read_token_cannot_list_or_revoke_tokens(db_client):
    body = register(db_client, "readmanage@example.com")
    created = make_token(db_client, body["access_token"], ["read"], "reader").json()
    read = created["token"]
    assert db_client.get("/api/v1/tokens", headers=auth(read)).status_code == 403
    assert db_client.delete(f"/api/v1/tokens/{created['id']}", headers=auth(read)).status_code == 403
    # the token it could not revoke still exists, so nothing was achieved by the attempt
    listed = db_client.get("/api/v1/tokens", headers=auth(body["access_token"])).json()
    assert [item["name"] for item in listed] == ["reader"]


def test_a_write_token_cannot_manage_tokens_either(db_client):
    body = register(db_client, "writemanage@example.com")
    write = make_token(db_client, body["access_token"], ["read", "write"], "writer").json()["token"]
    assert make_token(db_client, write, ["read"], "child").status_code == 403
    assert db_client.get("/api/v1/tokens", headers=auth(write)).status_code == 403


def test_an_admin_token_can_manage_tokens(db_client):
    body = register(db_client, "adminmanage@example.com")
    admin = make_token(db_client, body["access_token"], ["admin"], "admin").json()["token"]

    child = make_token(db_client, admin, ["admin"], "child")
    assert child.status_code == 201
    listed = db_client.get("/api/v1/tokens", headers=auth(admin))
    assert listed.status_code == 200
    assert {item["name"] for item in listed.json()} == {"admin", "child"}
    assert db_client.delete(f"/api/v1/tokens/{child.json()['id']}", headers=auth(admin)).status_code == 204
    assert {item["name"] for item in db_client.get("/api/v1/tokens", headers=auth(admin)).json()} == {"admin"}


def test_an_admin_token_can_pass_on_a_scope_it_holds(db_client):
    """Delegation stays inside the creating token's own scopes: admin plus read mints a read token."""
    body = register(db_client, "admindelegate@example.com")
    admin_read = make_token(db_client, body["access_token"], ["admin", "read"], "admin-read").json()["token"]

    child = make_token(db_client, admin_read, ["read"], "child-read")
    assert child.status_code == 201
    assert child.json()["scopes"] == ["read"]


def test_an_admin_token_still_cannot_grant_a_scope_it_lacks(db_client):
    """Admin is not a wildcard: the token only passes on what it holds."""
    body = register(db_client, "adminsubset@example.com")
    admin = make_token(db_client, body["access_token"], ["admin"], "admin").json()["token"]
    attempt = make_token(db_client, admin, ["read"], "child")
    assert attempt.status_code == 403
    assert "read" in attempt.json()["error"]["message"]


def test_a_session_jwt_keeps_full_token_management(db_client):
    body = register(db_client, "sessionmanage@example.com")
    session_headers = auth(body["access_token"])
    created = make_token(db_client, body["access_token"], ["read", "write"], "from-session")
    assert created.status_code == 201
    assert db_client.get("/api/v1/tokens", headers=session_headers).status_code == 200
    assert db_client.delete(f"/api/v1/tokens/{created.json()['id']}", headers=session_headers).status_code == 204
    assert db_client.get("/api/v1/tokens", headers=session_headers).json() == []


def test_a_token_cannot_touch_another_users_token(db_client):
    alice = register(db_client, "tok-alice@example.com")
    bob = register(db_client, "tok-bob@example.com")
    alice_admin = make_token(db_client, alice["access_token"], ["admin"], "alice-admin").json()["token"]
    bob_token = make_token(db_client, bob["access_token"], ["read"], "bob-reader").json()
    assert db_client.delete(f"/api/v1/tokens/{bob_token['id']}", headers=auth(alice_admin)).status_code == 404
