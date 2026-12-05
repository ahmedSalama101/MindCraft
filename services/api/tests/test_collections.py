"""G1: collections as a real table beside notes.folder. The folder field keeps working untouched."""
from __future__ import annotations

from tests.helpers import PASSWORD, auth, register


def _create(client, token, ws, name, parent_id=None):
    payload = {"name": name}
    if parent_id:
        payload["parent_id"] = parent_id
    return client.post(f"/api/v1/workspaces/{ws}/collections", json=payload, headers=auth(token))


def _list(client, token, ws):
    return client.get(f"/api/v1/workspaces/{ws}/collections", headers=auth(token))


def _note(client, token, ws, title="n", folder=None):
    payload = {"title": title, "body": "b"}
    if folder is not None:
        payload["folder"] = folder
    return client.post(f"/api/v1/workspaces/{ws}/notes", json=payload, headers=auth(token)).json()


def test_a_collection_is_created_listed_and_counted(db_client):
    owner = register(db_client, "coll-owner@example.com")
    ws = owner["workspace_id"]
    created = _create(db_client, owner["access_token"], ws, "Reading")
    assert created.status_code == 201, created.text
    collection = created.json()
    assert collection["name"] == "Reading" and collection["parent_id"] is None and collection["note_count"] == 0
    note = _note(db_client, owner["access_token"], ws, "in it")
    added = db_client.post(
        f"/api/v1/collections/{collection['id']}/notes", json={"note_id": note["id"]},
        headers=auth(owner["access_token"]),
    )
    assert added.status_code == 201 and added.json()["note_count"] == 1
    listing = _list(db_client, owner["access_token"], ws).json()
    assert [row["name"] for row in listing] == ["Reading"]
    assert listing[0]["note_count"] == 1
    inside = db_client.get(f"/api/v1/collections/{collection['id']}/notes", headers=auth(owner["access_token"]))
    assert [row["note_id"] for row in inside.json()] == [note["id"]]


def test_collections_nest_and_a_cycle_is_refused(db_client):
    owner = register(db_client, "coll-nest@example.com")
    ws = owner["workspace_id"]
    parent = _create(db_client, owner["access_token"], ws, "Parent").json()
    child = _create(db_client, owner["access_token"], ws, "Child", parent["id"]).json()
    assert child["parent_id"] == parent["id"]
    under_self = db_client.patch(
        f"/api/v1/collections/{parent['id']}", json={"parent_id": parent["id"]}, headers=auth(owner["access_token"])
    )
    assert under_self.status_code == 422
    under_child = db_client.patch(
        f"/api/v1/collections/{parent['id']}", json={"parent_id": child["id"]}, headers=auth(owner["access_token"])
    )
    assert under_child.status_code == 422
    moved = db_client.patch(
        f"/api/v1/collections/{child['id']}", json={"move_to_root": True}, headers=auth(owner["access_token"])
    )
    assert moved.json()["parent_id"] is None


def test_duplicate_names_are_refused_at_each_level_only(db_client):
    owner = register(db_client, "coll-dup@example.com")
    ws = owner["workspace_id"]
    first = _create(db_client, owner["access_token"], ws, "Work").json()
    assert _create(db_client, owner["access_token"], ws, "work").status_code == 409
    assert _create(db_client, owner["access_token"], ws, "Work", first["id"]).status_code == 201
    other = register(db_client, "coll-other@example.com")
    assert _create(db_client, other["access_token"], other["workspace_id"], "Work").status_code == 201


def test_a_parent_from_another_workspace_is_refused(db_client):
    owner = register(db_client, "coll-cross@example.com")
    other = register(db_client, "coll-cross2@example.com")
    foreign = _create(db_client, other["access_token"], other["workspace_id"], "Elsewhere").json()
    assert _create(db_client, owner["access_token"], owner["workspace_id"], "Mine", foreign["id"]).status_code == 422


def test_removing_a_note_and_deleting_a_collection_keep_the_notes(db_client):
    owner = register(db_client, "coll-keep@example.com")
    ws = owner["workspace_id"]
    collection = _create(db_client, owner["access_token"], ws, "Temp").json()
    note = _note(db_client, owner["access_token"], ws, "kept")
    db_client.post(
        f"/api/v1/collections/{collection['id']}/notes", json={"note_id": note["id"]},
        headers=auth(owner["access_token"]),
    )
    removed = db_client.delete(
        f"/api/v1/collections/{collection['id']}/notes/{note['id']}", headers=auth(owner["access_token"])
    )
    assert removed.status_code == 204
    assert db_client.get(f"/api/v1/notes/{note['id']}", headers=auth(owner["access_token"])).status_code == 200
    db_client.post(
        f"/api/v1/collections/{collection['id']}/notes", json={"note_id": note["id"]},
        headers=auth(owner["access_token"]),
    )
    assert db_client.delete(
        f"/api/v1/collections/{collection['id']}", headers=auth(owner["access_token"])
    ).status_code == 204
    assert db_client.get(f"/api/v1/notes/{note['id']}", headers=auth(owner["access_token"])).status_code == 200
    assert _list(db_client, owner["access_token"], ws).json() == []


def test_the_folder_field_still_works_alongside_collections(db_client):
    owner = register(db_client, "coll-folder@example.com")
    ws = owner["workspace_id"]
    collection = _create(db_client, owner["access_token"], ws, "By id").json()
    note = _note(db_client, owner["access_token"], ws, "both", folder="Projects/MindCraft")
    assert note["folder"] == "Projects/MindCraft"
    db_client.post(
        f"/api/v1/collections/{collection['id']}/notes", json={"note_id": note["id"]},
        headers=auth(owner["access_token"]),
    )
    reread = db_client.get(f"/api/v1/notes/{note['id']}", headers=auth(owner["access_token"])).json()
    assert reread["folder"] == "Projects/MindCraft"
    assert _list(db_client, owner["access_token"], ws).json()[0]["note_count"] == 1


def test_a_viewer_reads_but_does_not_change_collections(db_client):
    owner = register(db_client, "coll-perm@example.com")
    register(db_client, "coll-viewer@example.com")
    register(db_client, "coll-outsider@example.com")
    ws = owner["workspace_id"]
    collection = _create(db_client, owner["access_token"], ws, "Shared").json()
    db_client.post(
        f"/api/v1/workspaces/{ws}/members", json={"email": "coll-viewer@example.com", "role": "viewer"},
        headers=auth(owner["access_token"]),
    )
    viewer = db_client.post("/api/v1/auth/login", json={"email": "coll-viewer@example.com", "password": PASSWORD}).json()
    outsider = db_client.post(
        "/api/v1/auth/login", json={"email": "coll-outsider@example.com", "password": PASSWORD}
    ).json()
    assert _list(db_client, viewer["access_token"], ws).status_code == 200
    assert _create(db_client, viewer["access_token"], ws, "Nope").status_code == 403
    assert _list(db_client, outsider["access_token"], ws).status_code == 403
    assert db_client.get(
        f"/api/v1/collections/{collection['id']}/notes", headers=auth(outsider["access_token"])
    ).status_code == 403


def test_a_note_from_another_workspace_cannot_be_added(db_client):
    owner = register(db_client, "coll-ws1@example.com")
    other = register(db_client, "coll-ws2@example.com")
    collection = _create(db_client, owner["access_token"], owner["workspace_id"], "Only mine").json()
    foreign = _note(db_client, other["access_token"], other["workspace_id"], "theirs")
    response = db_client.post(
        f"/api/v1/collections/{collection['id']}/notes", json={"note_id": foreign["id"]},
        headers=auth(owner["access_token"]),
    )
    assert response.status_code == 404
