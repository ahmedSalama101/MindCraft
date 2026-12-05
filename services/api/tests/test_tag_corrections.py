"""B3 follow-up: a rename or delete must survive the next body edit that still carries the hashtag."""
from __future__ import annotations

from tests.helpers import auth, register


def _note(client, token, ws, body, title="n"):
    return client.post(
        f"/api/v1/workspaces/{ws}/notes", json={"title": title, "body": body}, headers=auth(token)
    ).json()


def _patch_note(client, token, note, body):
    """Always send the revision the server currently holds: a rename legitimately bumps it."""
    current = client.get(f"/api/v1/notes/{note['id']}", headers=auth(token)).json()
    return client.patch(
        f"/api/v1/notes/{note['id']}",
        json={"body": body},
        headers={**auth(token), "If-Match": str(current["revision"])},
    )


def _tag(client, token, ws, name, new_name=None):
    payload = {"name": name}
    if new_name:
        payload["new_name"] = new_name
    return client.post(f"/api/v1/workspaces/{ws}/tags", json=payload, headers=auth(token))


def _tags(client, token, ws):
    return {row["name"] for row in client.get(f"/api/v1/workspaces/{ws}/tags", headers=auth(token)).json()}


def test_a_renamed_tag_does_not_come_back_when_the_body_is_edited(db_client):
    owner = register(db_client, "tagcorr-rename@example.com")
    ws = owner["workspace_id"]
    note = _note(db_client, owner["access_token"], ws, "thinking about #alpha today")
    assert _tags(db_client, owner["access_token"], ws) == {"alpha"}
    assert _tag(db_client, owner["access_token"], ws, "alpha", "beta").status_code == 201
    assert _tags(db_client, owner["access_token"], ws) == {"beta"}
    edited = _patch_note(db_client, owner["access_token"], note, "thinking about #alpha today, still")
    assert edited.status_code == 200, edited.text
    assert "alpha" not in edited.json()["tags"]
    assert "beta" in edited.json()["tags"]
    assert _tags(db_client, owner["access_token"], ws) == {"beta"}
    for _ in range(2):
        again = db_client.get(f"/api/v1/notes/{note['id']}", headers=auth(owner["access_token"])).json()
        assert _patch_note(db_client, owner["access_token"], again, "still #alpha here").status_code == 200
    assert _tags(db_client, owner["access_token"], ws) == {"beta"}


def test_a_deleted_tag_stays_deleted_through_edits(db_client):
    owner = register(db_client, "tagcorr-delete@example.com")
    ws = owner["workspace_id"]
    note = _note(db_client, owner["access_token"], ws, "#alpha and #gamma")
    tag_id = next(
        row["id"]
        for row in db_client.get(f"/api/v1/workspaces/{ws}/tags", headers=auth(owner["access_token"])).json()
        if row["name"] == "alpha"
    )
    assert db_client.delete(f"/api/v1/tags/{tag_id}", headers=auth(owner["access_token"])).status_code == 204
    assert _tags(db_client, owner["access_token"], ws) == {"gamma"}
    edited = _patch_note(db_client, owner["access_token"], note, "#alpha and #gamma, edited")
    assert edited.status_code == 200
    assert "alpha" not in edited.json()["tags"]
    assert _tags(db_client, owner["access_token"], ws) == {"gamma"}


def test_a_rename_chain_follows_to_the_last_name(db_client):
    owner = register(db_client, "tagcorr-chain@example.com")
    ws = owner["workspace_id"]
    note = _note(db_client, owner["access_token"], ws, "#alpha")
    _tag(db_client, owner["access_token"], ws, "alpha", "beta")
    _tag(db_client, owner["access_token"], ws, "beta", "gamma")
    assert _tags(db_client, owner["access_token"], ws) == {"gamma"}
    edited = _patch_note(db_client, owner["access_token"], note, "#alpha again")
    assert edited.json()["tags"] == ["gamma"]


def test_a_no_op_rename_touches_nothing(db_client):
    owner = register(db_client, "tagcorr-noop@example.com")
    ws = owner["workspace_id"]
    note = _note(db_client, owner["access_token"], ws, "#alpha")
    before = db_client.get(f"/api/v1/notes/{note['id']}", headers=auth(owner["access_token"])).json()
    response = _tag(db_client, owner["access_token"], ws, "alpha", "alpha")
    assert response.status_code == 201
    after = db_client.get(f"/api/v1/notes/{note['id']}", headers=auth(owner["access_token"])).json()
    assert after["revision"] == before["revision"]
    assert after["updated_at"] == before["updated_at"]
    assert _patch_note(db_client, owner["access_token"], after, "#alpha still").status_code == 200


def test_an_explicitly_assigned_tag_is_corrected_too(db_client):
    owner = register(db_client, "tagcorr-explicit@example.com")
    ws = owner["workspace_id"]
    note = _note(db_client, owner["access_token"], ws, "no hashtag here")
    assert db_client.patch(
        f"/api/v1/notes/{note['id']}",
        json={"tags": ["alpha"]},
        headers={**auth(owner["access_token"]), "If-Match": str(note["revision"])},
    ).status_code == 200
    _tag(db_client, owner["access_token"], ws, "alpha", "beta")
    reread = db_client.get(f"/api/v1/notes/{note['id']}", headers=auth(owner["access_token"])).json()
    assert reread["tags"] == ["beta"]
    assert _tags(db_client, owner["access_token"], ws) == {"beta"}
