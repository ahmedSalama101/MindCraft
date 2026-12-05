"""Purge is irreversible, so it requires the same If-Match compare-and-set as an edit."""
from __future__ import annotations

from tests.helpers import auth, register


def _note(client, token, ws):
    return client.post(
        f"/api/v1/workspaces/{ws}/notes", json={"title": "doomed", "body": "b"}, headers=auth(token)
    ).json()


def test_purge_without_if_match_is_refused_and_deletes_nothing(db_client):
    owner = register(db_client, "purge-ifmatch@example.com")
    note = _note(db_client, owner["access_token"], owner["workspace_id"])
    response = db_client.delete(f"/api/v1/notes/{note['id']}?purge=true", headers=auth(owner["access_token"]))
    assert response.status_code == 428
    assert db_client.get(f"/api/v1/notes/{note['id']}", headers=auth(owner["access_token"])).status_code == 200


def test_purge_with_a_stale_revision_is_a_conflict(db_client):
    owner = register(db_client, "purge-stale@example.com")
    note = _note(db_client, owner["access_token"], owner["workspace_id"])
    edited = db_client.patch(
        f"/api/v1/notes/{note['id']}",
        json={"title": "renamed"},
        headers={**auth(owner["access_token"]), "If-Match": str(note["revision"])},
    )
    assert edited.status_code == 200
    stale = db_client.delete(
        f"/api/v1/notes/{note['id']}?purge=true",
        headers={**auth(owner["access_token"]), "If-Match": str(note["revision"])},
    )
    assert stale.status_code == 409
    assert db_client.get(f"/api/v1/notes/{note['id']}", headers=auth(owner["access_token"])).status_code == 200


def test_purge_with_the_current_revision_works_and_soft_delete_still_needs_no_header(db_client):
    owner = register(db_client, "purge-current@example.com")
    ws = owner["workspace_id"]
    note = _note(db_client, owner["access_token"], ws)
    assert db_client.delete(f"/api/v1/notes/{note['id']}", headers=auth(owner["access_token"])).status_code == 204
    restored = db_client.post(f"/api/v1/notes/{note['id']}/restore", headers=auth(owner["access_token"])).json()
    purged = db_client.delete(
        f"/api/v1/notes/{note['id']}?purge=true",
        headers={**auth(owner["access_token"]), "If-Match": str(restored["revision"])},
    )
    assert purged.status_code == 204
    assert db_client.get(f"/api/v1/notes/{note['id']}", headers=auth(owner["access_token"])).status_code == 404
