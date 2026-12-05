"""G4: the audit trail. Every listed mutation leaves one row, and the read side is owner-only."""
from __future__ import annotations

from tests.helpers import PASSWORD, auth, register

NOTE_BODY = "private body text that must never land in the log"


def _if_match(note):
    return {"If-Match": str(note["revision"])}


def _audit(client, token, ws, **params):
    return client.get(f"/api/v1/workspaces/{ws}/audit", params=params, headers=auth(token))


def _actions(client, token, ws, **params):
    response = _audit(client, token, ws, **params)
    assert response.status_code == 200, response.text
    return [entry["action"] for entry in response.json()["entries"]]


def test_a_note_lifecycle_is_recorded_in_order(db_client):
    owner = register(db_client, "audit-owner@example.com")
    ws = owner["workspace_id"]
    note = db_client.post(
        f"/api/v1/workspaces/{ws}/notes", json={"title": "a", "body": "b"}, headers=auth(owner["access_token"])
    ).json()
    patched = db_client.patch(
        f"/api/v1/notes/{note['id']}",
        json={"title": "renamed"},
        headers={**auth(owner["access_token"]), **_if_match(note)},
    )
    assert patched.status_code == 200, patched.text
    db_client.delete(f"/api/v1/notes/{note['id']}", headers=auth(owner["access_token"]))
    db_client.post(f"/api/v1/notes/{note['id']}/restore", headers=auth(owner["access_token"]))
    actions = _actions(db_client, owner["access_token"], ws)
    for expected in ("note.create", "note.update", "note.delete", "note.restore"):
        assert expected in actions
    assert actions.index("note.create") > actions.index("note.restore")


def test_an_entry_names_the_actor_the_target_and_the_fields_but_not_the_content(db_client):
    owner = register(db_client, "audit-fields@example.com")
    ws = owner["workspace_id"]
    note = db_client.post(
        f"/api/v1/workspaces/{ws}/notes", json={"title": "t", "body": NOTE_BODY}, headers=auth(owner["access_token"])
    ).json()
    patched = db_client.patch(
        f"/api/v1/notes/{note['id']}",
        json={"body": NOTE_BODY + " edited"},
        headers={**auth(owner["access_token"]), **_if_match(note)},
    )
    assert patched.status_code == 200, patched.text
    entries = _audit(db_client, owner["access_token"], ws, action="note.update").json()["entries"]
    assert len(entries) == 1
    entry = entries[0]
    assert entry["actor_email"] == "audit-fields@example.com"
    assert entry["target_type"] == "note"
    assert entry["target_id"] == note["id"]
    assert entry["detail"] == {"fields": ["body"]}
    assert NOTE_BODY not in str(entry["detail"])


def test_purge_is_recorded_as_its_own_action(db_client):
    owner = register(db_client, "audit-purge@example.com")
    ws = owner["workspace_id"]
    note = db_client.post(
        f"/api/v1/workspaces/{ws}/notes", json={"title": "gone", "body": "x"}, headers=auth(owner["access_token"])
    ).json()
    purged = db_client.delete(f"/api/v1/notes/{note['id']}?purge=true", headers={**auth(owner["access_token"]), "If-Match": str(note["revision"])})
    assert purged.status_code == 204
    assert _audit(db_client, owner["access_token"], ws, action="note.purge").json()["entries"]


def test_membership_and_workspace_changes_are_recorded(db_client):
    owner = register(db_client, "audit-members@example.com")
    register(db_client, "audit-guest@example.com")
    ws = owner["workspace_id"]
    added = db_client.post(
        f"/api/v1/workspaces/{ws}/members",
        json={"email": "audit-guest@example.com", "role": "viewer"},
        headers=auth(owner["access_token"]),
    ).json()
    db_client.patch(
        f"/api/v1/workspaces/{ws}/members/{added['user_id']}",
        json={"role": "editor"},
        headers=auth(owner["access_token"]),
    )
    db_client.delete(f"/api/v1/workspaces/{ws}/members/{added['user_id']}", headers=auth(owner["access_token"]))
    db_client.patch(f"/api/v1/workspaces/{ws}", json={"name": "Renamed"}, headers=auth(owner["access_token"]))
    entries = _audit(db_client, owner["access_token"], ws).json()["entries"]
    actions = [entry["action"] for entry in entries]
    assert {"member.add", "member.role_change", "member.remove", "workspace.update"} <= set(actions)
    role_change = next(entry for entry in entries if entry["action"] == "member.role_change")
    assert role_change["detail"] == {"from": "viewer", "to": "editor"}
    assert role_change["target_id"] == added["user_id"]


def test_account_events_are_visible_to_their_actor_and_carry_no_secret(db_client):
    owner = register(db_client, "audit-token@example.com")
    created = db_client.post(
        "/api/v1/tokens", json={"name": "cli", "scopes": ["read"]}, headers=auth(owner["access_token"])
    ).json()
    db_client.delete(f"/api/v1/tokens/{created['id']}", headers=auth(owner["access_token"]))
    db_client.post(
        "/api/v1/auth/change-password",
        json={"current_password": PASSWORD, "new_password": "another long passphrase"},
        headers=auth(owner["access_token"]),
    )
    response = db_client.get("/api/v1/audit/me", headers=auth(owner["access_token"]))
    assert response.status_code == 200, response.text
    entries = response.json()["entries"]
    actions = [entry["action"] for entry in entries]
    assert {"token.create", "token.revoke", "user.password_change"} <= set(actions)
    assert created["token"] not in str(entries)
    assert "another long passphrase" not in str(entries)
    assert PASSWORD not in str(entries)


def test_only_the_owner_reads_the_workspace_log(db_client):
    owner = register(db_client, "audit-ro@example.com")
    register(db_client, "audit-editor@example.com")
    register(db_client, "audit-stranger@example.com")
    ws = owner["workspace_id"]
    db_client.post(
        f"/api/v1/workspaces/{ws}/members",
        json={"email": "audit-editor@example.com", "role": "editor"},
        headers=auth(owner["access_token"]),
    )
    editor = db_client.post(
        "/api/v1/auth/login", json={"email": "audit-editor@example.com", "password": PASSWORD}
    ).json()
    stranger = db_client.post(
        "/api/v1/auth/login", json={"email": "audit-stranger@example.com", "password": PASSWORD}
    ).json()
    assert _audit(db_client, editor["access_token"], ws).status_code == 403
    assert _audit(db_client, stranger["access_token"], ws).status_code == 403
    assert db_client.get(f"/api/v1/workspaces/{ws}/audit").status_code == 401


def test_a_deleted_workspace_and_its_log_survive_for_the_owner(db_client):
    owner = register(db_client, "audit-deleted@example.com")
    register(db_client, "audit-deleted-guest@example.com")
    ws = owner["workspace_id"]
    db_client.post(
        f"/api/v1/workspaces/{ws}/members",
        json={"email": "audit-deleted-guest@example.com", "role": "editor"},
        headers=auth(owner["access_token"]),
    ).json()
    note = db_client.post(
        f"/api/v1/workspaces/{ws}/notes", json={"title": "gone", "body": "x"}, headers=auth(owner["access_token"])
    ).json()
    db_client.delete(f"/api/v1/notes/{note['id']}?purge=true", headers={**auth(owner["access_token"]), "If-Match": str(note["revision"])})
    assert db_client.delete(f"/api/v1/workspaces/{ws}", headers=auth(owner["access_token"])).status_code == 204
    assert db_client.get(f"/api/v1/workspaces/{ws}", headers=auth(owner["access_token"])).status_code == 404
    mine = db_client.get("/api/v1/audit/me", headers=auth(owner["access_token"]))
    assert mine.status_code == 200, mine.text
    actions = [entry["action"] for entry in mine.json()["entries"]]
    assert {"workspace.delete", "member.add", "note.purge"} <= set(actions)
    deletion = next(entry for entry in mine.json()["entries"] if entry["action"] == "workspace.delete")
    assert deletion["workspace_id"] == ws
    still_readable = _audit(db_client, owner["access_token"], ws, action="workspace.delete")
    assert still_readable.status_code == 200
    assert still_readable.json()["entries"][0]["target_id"] == ws
    guest = db_client.post(
        "/api/v1/auth/login", json={"email": "audit-deleted-guest@example.com", "password": PASSWORD}
    ).json()
    assert _audit(db_client, guest["access_token"], ws).status_code == 403
    guest_actions = [entry["action"] for entry in db_client.get("/api/v1/audit/me", headers=auth(guest["access_token"])).json()["entries"]]
    assert "workspace.delete" not in guest_actions


def test_filters_and_paging_narrow_the_log(db_client):
    owner = register(db_client, "audit-filter@example.com")
    ws = owner["workspace_id"]
    notes = [
        db_client.post(
            f"/api/v1/workspaces/{ws}/notes", json={"title": f"n{i}", "body": "b"}, headers=auth(owner["access_token"])
        ).json()
        for i in range(4)
    ]
    ids = [note["id"] for note in notes]
    db_client.patch(
        f"/api/v1/notes/{ids[0]}", json={"title": "one"}, headers={**auth(owner["access_token"]), **_if_match(notes[0])}
    )
    created = _audit(db_client, owner["access_token"], ws, action="note.create", limit=2)
    assert created.status_code == 200
    first = created.json()
    assert len(first["entries"]) == 2 and first["next_cursor"]
    rest = _audit(
        db_client, owner["access_token"], ws, action="note.create", limit=2, cursor=first["next_cursor"]
    ).json()
    assert len(rest["entries"]) == 2 and rest["next_cursor"] is None
    seen = {entry["target_id"] for entry in first["entries"] + rest["entries"]}
    assert seen == set(ids)
    by_target = _audit(db_client, owner["access_token"], ws, target_id=ids[0]).json()["entries"]
    assert {entry["action"] for entry in by_target} == {"note.create", "note.update"}
    by_actor = _audit(db_client, owner["access_token"], ws, actor_id=by_target[0]["actor_id"]).json()["entries"]
    assert len(by_actor) == 6
    assert "user.register" in {entry["action"] for entry in by_actor}
    future = _audit(db_client, owner["access_token"], ws, since="2999-01-01T00:00:00Z").json()
    assert future["entries"] == []
    assert _audit(db_client, owner["access_token"], ws, cursor="nonsense").status_code == 422
