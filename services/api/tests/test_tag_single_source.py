"""B3: notes.tags is the authority, so renaming or deleting a tag must not be undone by the next edit."""
from __future__ import annotations

from tests.helpers import auth, register
from tests.test_notes import create_note


def _patch_body(client, body, note_id, revision, text):
    return client.patch(
        f"/api/v1/notes/{note_id}",
        json={"body": text},
        headers={**auth(body["access_token"]), "If-Match": str(revision)},
    )


def test_renaming_a_tag_survives_the_next_body_edit(db_client):
    user = register(db_client, "tag-rename@example.com")
    wid = user["workspace_id"]
    note = create_note(db_client, user, wid, tags=["alpha"])
    renamed = db_client.post(
        f"/api/v1/workspaces/{wid}/tags", json={"name": "alpha", "new_name": "beta"}, headers=auth(user["access_token"])
    )
    assert renamed.status_code in (200, 201), renamed.text

    current = db_client.get(f"/api/v1/notes/{note['id']}", headers=auth(user["access_token"])).json()
    assert current["tags"] == ["beta"]
    assert current["revision"] == note["revision"] + 1

    edited = _patch_body(db_client, user, note["id"], current["revision"], "edited")
    assert edited.json()["tags"] == ["beta"]
    names = [tag["name"] for tag in db_client.get(f"/api/v1/workspaces/{wid}/tags", headers=auth(user["access_token"])).json()]
    assert names == ["beta"]


def test_renaming_onto_an_existing_tag_merges_without_duplicates(db_client):
    user = register(db_client, "tag-merge@example.com")
    wid = user["workspace_id"]
    note = create_note(db_client, user, wid, tags=["alpha", "beta"])
    db_client.post(
        f"/api/v1/workspaces/{wid}/tags", json={"name": "alpha", "new_name": "gamma"}, headers=auth(user["access_token"])
    )
    current = db_client.get(f"/api/v1/notes/{note['id']}", headers=auth(user["access_token"])).json()
    assert sorted(current["tags"]) == ["beta", "gamma"]


def test_deleting_a_tag_survives_the_next_body_edit(db_client):
    user = register(db_client, "tag-delete@example.com")
    wid = user["workspace_id"]
    note = create_note(db_client, user, wid, tags=["alpha"])
    tags = db_client.get(f"/api/v1/workspaces/{wid}/tags", headers=auth(user["access_token"])).json()
    assert db_client.delete(f"/api/v1/tags/{tags[0]['id']}", headers=auth(user["access_token"])).status_code == 204

    current = db_client.get(f"/api/v1/notes/{note['id']}", headers=auth(user["access_token"])).json()
    assert current["tags"] == []
    edited = _patch_body(db_client, user, note["id"], current["revision"], "edited")
    assert edited.json()["tags"] == []
    assert db_client.get(f"/api/v1/workspaces/{wid}/tags", headers=auth(user["access_token"])).json() == []
