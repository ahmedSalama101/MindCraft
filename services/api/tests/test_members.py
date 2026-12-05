"""G2: membership management. Owner-only, and a workspace can never be left without an owner."""
from __future__ import annotations

from tests.helpers import auth, register


def _members(client, token, ws):
    return client.get(f"/api/v1/workspaces/{ws}/members", headers=auth(token))


def _add(client, token, ws, email, role="editor"):
    return client.post(f"/api/v1/workspaces/{ws}/members", json={"email": email, "role": role}, headers=auth(token))


def _role(client, token, ws, user_id, role):
    return client.patch(f"/api/v1/workspaces/{ws}/members/{user_id}", json={"role": role}, headers=auth(token))


def _remove(client, token, ws, user_id):
    return client.delete(f"/api/v1/workspaces/{ws}/members/{user_id}", headers=auth(token))


def _user_id(client, token, ws, email):
    return next(m["user_id"] for m in _members(client, token, ws).json() if m["email"] == email)


def test_owner_adds_a_member_by_email_and_that_member_can_open_the_workspace(db_client):
    owner = register(db_client, "owner@example.com")
    guest = register(db_client, "guest@example.com")
    ws = owner["workspace_id"]
    added = _add(db_client, owner["access_token"], ws, "guest@example.com", "viewer")
    assert added.status_code == 201, added.text
    assert added.json()["role"] == "viewer"
    assert added.json()["user_id"] == _user_id(db_client, owner["access_token"], ws, "guest@example.com")
    assert db_client.get(f"/api/v1/workspaces/{ws}", headers=auth(guest["access_token"])).status_code == 200
    listing = _members(db_client, owner["access_token"], ws).json()
    assert {m["email"] for m in listing} == {"owner@example.com", "guest@example.com"}


def test_adding_an_unknown_email_or_a_duplicate_is_refused(db_client):
    owner = register(db_client, "owner2@example.com")
    register(db_client, "dup@example.com")
    ws = owner["workspace_id"]
    assert _add(db_client, owner["access_token"], ws, "nobody@example.com").status_code == 404
    assert _add(db_client, owner["access_token"], ws, "dup@example.com").status_code == 201
    duplicate = _add(db_client, owner["access_token"], ws, "dup@example.com")
    assert duplicate.status_code == 409


def test_roles_change_and_the_change_takes_effect(db_client):
    owner = register(db_client, "owner3@example.com")
    register(db_client, "mover@example.com")
    ws = owner["workspace_id"]
    _add(db_client, owner["access_token"], ws, "mover@example.com", "viewer")
    mover_id = _user_id(db_client, owner["access_token"], ws, "mover@example.com")
    assert _role(db_client, owner["access_token"], ws, mover_id, "editor").json()["role"] == "editor"
    mover = db_client.post("/api/v1/auth/login", json={"email": "mover@example.com", "password": "correct horse battery"}).json()
    created = db_client.post(
        f"/api/v1/workspaces/{ws}/notes", json={"title": "shared", "body": "hi"}, headers=auth(mover["access_token"])
    )
    assert created.status_code == 201, created.text
    assert _role(db_client, owner["access_token"], ws, mover_id, "viewer").json()["role"] == "viewer"
    blocked = db_client.post(
        f"/api/v1/workspaces/{ws}/notes", json={"title": "again", "body": "hi"}, headers=auth(mover["access_token"])
    )
    assert blocked.status_code == 403


def test_a_removed_member_loses_access_and_their_notes_stay(db_client):
    owner = register(db_client, "owner4@example.com")
    register(db_client, "leaver@example.com")
    ws = owner["workspace_id"]
    _add(db_client, owner["access_token"], ws, "leaver@example.com", "editor")
    leaver = db_client.post("/api/v1/auth/login", json={"email": "leaver@example.com", "password": "correct horse battery"}).json()
    note = db_client.post(
        f"/api/v1/workspaces/{ws}/notes", json={"title": "kept", "body": "text"}, headers=auth(leaver["access_token"])
    ).json()
    leaver_id = _user_id(db_client, owner["access_token"], ws, "leaver@example.com")
    assert _remove(db_client, owner["access_token"], ws, leaver_id).status_code == 204
    assert db_client.get(f"/api/v1/workspaces/{ws}", headers=auth(leaver["access_token"])).status_code == 403
    assert db_client.get(f"/api/v1/notes/{note['id']}", headers=auth(owner["access_token"])).status_code == 200


def test_the_last_owner_cannot_be_demoted_or_removed(db_client):
    owner = register(db_client, "owner5@example.com")
    ws = owner["workspace_id"]
    owner_id = _user_id(db_client, owner["access_token"], ws, "owner5@example.com")
    demote = _role(db_client, owner["access_token"], ws, owner_id, "editor")
    assert demote.status_code == 409
    assert demote.json()["error"]["code"] == "last_owner"
    removal = _remove(db_client, owner["access_token"], ws, owner_id)
    assert removal.status_code == 409
    assert removal.json()["error"]["code"] == "last_owner"
    assert _members(db_client, owner["access_token"], ws).json()[0]["role"] == "owner"


def test_with_a_second_owner_the_first_one_can_go(db_client):
    owner = register(db_client, "owner6@example.com")
    register(db_client, "second@example.com")
    ws = owner["workspace_id"]
    _add(db_client, owner["access_token"], ws, "second@example.com", "owner")
    owner_id = _user_id(db_client, owner["access_token"], ws, "owner6@example.com")
    second = db_client.post("/api/v1/auth/login", json={"email": "second@example.com", "password": "correct horse battery"}).json()
    assert _role(db_client, owner["access_token"], ws, owner_id, "viewer").status_code == 200
    assert _remove(db_client, second["access_token"], ws, owner_id).status_code == 204
    assert [m["email"] for m in _members(db_client, second["access_token"], ws).json()] == ["second@example.com"]


def test_only_an_owner_manages_membership(db_client):
    owner = register(db_client, "owner7@example.com")
    register(db_client, "editor@example.com")
    register(db_client, "outsider@example.com")
    ws = owner["workspace_id"]
    _add(db_client, owner["access_token"], ws, "editor@example.com", "editor")
    editor = db_client.post("/api/v1/auth/login", json={"email": "editor@example.com", "password": "correct horse battery"}).json()
    outsider = db_client.post("/api/v1/auth/login", json={"email": "outsider@example.com", "password": "correct horse battery"}).json()
    assert _add(db_client, editor["access_token"], ws, "outsider@example.com").status_code == 403
    assert _add(db_client, outsider["access_token"], ws, "outsider@example.com").status_code == 403
    assert _members(db_client, outsider["access_token"], ws).status_code == 403
    assert _members(db_client, editor["access_token"], ws).status_code == 200


def test_an_unknown_role_is_refused(db_client):
    owner = register(db_client, "owner8@example.com")
    register(db_client, "someone@example.com")
    ws = owner["workspace_id"]
    assert _add(db_client, owner["access_token"], ws, "someone@example.com", "admin").status_code == 422
