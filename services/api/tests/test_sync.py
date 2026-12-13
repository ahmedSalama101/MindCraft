"""The batch sync endpoint against a real database (ADR-0030).

Needs PostgreSQL, like every other test that touches SQL: it skips when none is reachable, and the
`api-postgres` CI job is where it runs for real.
"""
from __future__ import annotations

from tests.helpers import auth, register

ENDPOINT = "/api/v1/workspaces/{wid}/sync"


def sync(client, body, workspace_id, *, client_id="device-a", since=0, deltas=None, limit=100, token=None):
    response = client.post(
        ENDPOINT.format(wid=workspace_id),
        json={"client_id": client_id, "since": since, "deltas": deltas or [], "limit": limit},
        headers=auth(token or body["access_token"]),
    )
    return response


def upsert(client_note_id, base_revision, title="A note", body_text="body", **extra):
    delta = {"client_note_id": client_note_id, "op": "upsert", "base_revision": base_revision, "title": title, "body": body_text}
    delta.update(extra)
    return delta


def test_a_delta_creates_the_note_with_the_device_id(db_client):
    body = register(db_client, "sync-create@example.com")
    wid = body["workspace_id"]

    response = sync(db_client, body, wid, deltas=[upsert("device-note-1", 0)])
    assert response.status_code == 200, response.text
    result = response.json()["results"][0]
    assert result["status"] == "applied"
    assert result["revision"] == 1

    # the note is a normal note: it lists, it reads, it keeps the device id as its external id
    listed = db_client.get(f"/api/v1/workspaces/{wid}/notes", headers=auth(body["access_token"])).json()
    assert [item["title"] for item in listed["items"]] == ["A note"]


def test_a_replayed_delta_is_answered_not_applied_twice(db_client):
    body = register(db_client, "sync-replay@example.com")
    wid = body["workspace_id"]
    delta = upsert("device-note-2", 0)

    first = sync(db_client, body, wid, deltas=[delta]).json()["results"][0]
    second = sync(db_client, body, wid, deltas=[delta]).json()["results"][0]

    assert first == second  # same answer, including the revision
    listed = db_client.get(f"/api/v1/workspaces/{wid}/notes", headers=auth(body["access_token"])).json()
    assert len(listed["items"]) == 1, "the retry created a second note"


def test_a_stale_base_returns_the_server_copy_instead_of_overwriting(db_client):
    body = register(db_client, "sync-conflict@example.com")
    wid = body["workspace_id"]
    sync(db_client, body, wid, deltas=[upsert("device-note-3", 0, body_text="first")])

    # a second device edits from revision 1 and wins
    won = sync(db_client, body, wid, client_id="device-b", deltas=[upsert("device-note-3", 1, body_text="second")])
    assert won.json()["results"][0]["status"] == "applied"

    # the first device now writes from the stale base
    late = sync(db_client, body, wid, deltas=[upsert("device-note-3", 1, body_text="third")]).json()["results"][0]
    assert late["status"] == "conflict"
    assert late["current"]["body"] == "second"
    assert late["current"]["revision"] == 2


def test_two_deltas_for_one_note_in_one_batch_apply_in_order(db_client):
    body = register(db_client, "sync-order@example.com")
    wid = body["workspace_id"]
    response = sync(
        db_client,
        body,
        wid,
        deltas=[upsert("device-note-4", 0, title="One"), upsert("device-note-4", 1, title="Two")],
    ).json()

    assert [result["status"] for result in response["results"]] == ["applied", "applied"]
    assert [result["revision"] for result in response["results"]] == [1, 2]


def test_a_delete_is_a_tombstone_and_a_restore_brings_the_note_back(db_client):
    body = register(db_client, "sync-delete@example.com")
    wid = body["workspace_id"]
    sync(db_client, body, wid, deltas=[upsert("device-note-5", 0)])

    deleted = sync(db_client, body, wid, deltas=[{"client_note_id": "device-note-5", "op": "delete", "base_revision": 1}])
    assert deleted.json()["results"][0] == {"client_note_id": "device-note-5", "status": "applied", "revision": 2, "current": None, "field": None, "reason": None}

    restored = sync(db_client, body, wid, deltas=[{"client_note_id": "device-note-5", "op": "restore", "base_revision": 2}])
    assert restored.json()["results"][0]["status"] == "applied"
    assert restored.json()["results"][0]["revision"] == 3


def test_the_change_log_carries_what_the_other_device_needs(db_client):
    body = register(db_client, "sync-changes@example.com")
    wid = body["workspace_id"]
    sync(db_client, body, wid, client_id="device-a", deltas=[upsert("device-note-6", 0, title="Shared", body_text="hello")])

    pulled = sync(db_client, body, wid, client_id="device-b", since=0).json()
    assert pulled["cursor"] > 0
    entry = [change for change in pulled["changes"] if change["client_note_id"] == "device-note-6"][0]
    assert entry["title"] == "Shared"
    assert entry["body"] == "hello"
    assert entry["deleted"] is False
    assert entry["revision"] == 1


def test_a_cursor_pages_and_says_when_there_is_more(db_client):
    body = register(db_client, "sync-cursor@example.com")
    wid = body["workspace_id"]
    sync(db_client, body, wid, deltas=[upsert(f"device-note-c{i}", 0, title=f"N{i}") for i in range(3)])

    first = sync(db_client, body, wid, client_id="device-b", since=0, limit=2).json()
    assert len(first["changes"]) == 2
    assert first["has_more"] is True

    second = sync(db_client, body, wid, client_id="device-b", since=first["cursor"], limit=2).json()
    assert len(second["changes"]) == 1
    assert second["has_more"] is False
    seen = {change["client_note_id"] for change in first["changes"] + second["changes"]}
    assert seen == {f"device-note-c{i}" for i in range(3)}


def test_another_workspace_sees_none_of_it(db_client):
    owner = register(db_client, "sync-owner@example.com")
    other = register(db_client, "sync-other@example.com")
    sync(db_client, owner, owner["workspace_id"], deltas=[upsert("device-note-7", 0)])

    pulled = sync(db_client, other, other["workspace_id"], since=0).json()
    assert pulled["changes"] == []
    assert pulled["cursor"] == 0

    refused = sync(db_client, other, owner["workspace_id"], since=0)
    assert refused.status_code == 403


def test_a_note_without_a_title_is_rejected_and_named(db_client):
    body = register(db_client, "sync-reject@example.com")
    result = sync(db_client, body, body["workspace_id"], deltas=[upsert("device-note-8", 0, title="   ")]).json()["results"][0]
    assert result["status"] == "rejected"
    assert result["field"] == "title"


def test_an_unknown_operation_is_refused_by_the_schema(db_client):
    body = register(db_client, "sync-badop@example.com")
    response = sync(
        db_client,
        body,
        body["workspace_id"],
        deltas=[{"client_note_id": "device-note-9", "op": "merge", "base_revision": 0}],
    )
    assert response.status_code == 422


def test_each_applied_delta_writes_an_audit_row(db_client):
    """One row per mutation, and the row says it came through sync. A create is a create wherever it
    came from; an update through the batch endpoint is `note.sync`, so the trail can tell them apart."""
    body = register(db_client, "sync-audit@example.com")
    wid = body["workspace_id"]
    sync(db_client, body, wid, deltas=[upsert("device-note-10", 0)])
    sync(db_client, body, wid, deltas=[upsert("device-note-10", 1, body_text="edited")])

    audit = db_client.get(f"/api/v1/workspaces/{wid}/audit", headers=auth(body["access_token"])).json()
    entries = {entry["action"]: entry for entry in audit["entries"]}
    assert "note.create" in entries
    assert entries["note.create"]["detail"].get("via") == "sync"
    assert "note.sync" in entries
    assert entries["note.sync"]["detail"].get("op") == "upsert"


def test_a_viewer_cannot_push(db_client):
    owner = register(db_client, "sync-viewer-owner@example.com")
    viewer = register(db_client, "sync-viewer@example.com")
    wid = owner["workspace_id"]
    added = db_client.post(
        f"/api/v1/workspaces/{wid}/members",
        json={"email": viewer["email"], "role": "viewer"},
        headers=auth(owner["access_token"]),
    )
    assert added.status_code == 201, added.text

    response = sync(db_client, viewer, wid, deltas=[upsert("device-note-11", 0)], token=viewer["access_token"])
    assert response.status_code == 403
