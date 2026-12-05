"""S7.1 import and S7.2 export of the PWA version 2 backup, against a real database and disk."""
from __future__ import annotations

import base64
import hashlib
import json
from pathlib import Path

import pytest

from api.core.config import get_settings
from tests.helpers import auth, register

PNG = b"\x89PNG\r\n\x1a\n" + b"\x00" * 64
FIXTURES = Path(__file__).parent / "fixtures"


@pytest.fixture
def storage(tmp_path, monkeypatch):
    root = tmp_path / "files"
    monkeypatch.setenv("STORAGE_DIR", str(root))
    monkeypatch.setenv("MAX_UPLOAD_MB", "25")
    get_settings.cache_clear()
    yield root
    get_settings.cache_clear()


def upload_backup(client, token, workspace_id, payload):
    raw = payload if isinstance(payload, bytes) else json.dumps(payload).encode()
    return client.post(
        f"/api/v1/workspaces/{workspace_id}/import",
        files={"file": ("backup.json", raw, "application/json")},
        headers=auth(token),
    )


def pwa_backup(notes, files=None, version=2):
    return {
        "app": "mindcraft",
        "version": version,
        "exported": "2026-12-05T00:00:00.000Z",
        "notes": notes,
        "folders": sorted({note.get("folder", "") for note in notes if note.get("folder")}),
        "files": files or [],
    }


def test_import_a_version_2_backup_with_attachments(db_client, storage):
    body = register(db_client, "import@example.com")
    token, wid = body["access_token"], body["workspace_id"]
    backup = pwa_backup(
        [
            {
                "id": "abc123",
                "title": "Groceries",
                "folder": "home",
                "content": "milk #errand and a photo attach:file1",
                "created": 1764892800000,
                "updated": 1764896400000,
            },
            {
                "id": "def456",
                "title": "Plan",
                "folder": "",
                "content": "see [[Groceries]]",
                "created": 1764892800000,
                "updated": 1764892800000,
            },
        ],
        files=[{"id": "file1", "name": "photo.png", "type": "image/png", "size": len(PNG), "data": base64.b64encode(PNG).decode()}],
    )
    response = upload_backup(db_client, token, wid, backup)
    assert response.status_code == 200, response.text
    stats = response.json()
    assert stats["notes_created"] == 2
    assert stats["attachments_created"] == 1

    listing = db_client.get(f"/api/v1/workspaces/{wid}/notes", headers=auth(token)).json()["items"]
    assert {item["title"] for item in listing} == {"Groceries", "Plan"}
    groceries = next(item for item in listing if item["title"] == "Groceries")
    assert groceries["tags"] == ["errand"]
    detail = db_client.get(f"/api/v1/notes/{groceries['id']}", headers=auth(token)).json()
    assert detail["folder"] == "home"
    plan = next(item for item in listing if item["title"] == "Plan")
    assert db_client.get(f"/api/v1/notes/{plan['id']}", headers=auth(token)).json()["links"][0]["target_note_id"] == groceries["id"]
    stored = [path for path in storage.rglob("*") if path.is_file()]
    assert len(stored) == 1 and stored[0].read_bytes() == PNG


def test_reimporting_the_same_backup_changes_nothing(db_client, storage):
    body = register(db_client, "reimport@example.com")
    token, wid = body["access_token"], body["workspace_id"]
    backup = pwa_backup([{"id": "same1", "title": "One", "folder": "", "content": "hello"}])
    assert upload_backup(db_client, token, wid, backup).json()["notes_created"] == 1
    second = upload_backup(db_client, token, wid, backup).json()
    assert second["notes_created"] == 0
    assert second["notes_unchanged"] == 1
    listing = db_client.get(f"/api/v1/workspaces/{wid}/notes", headers=auth(token)).json()["items"]
    assert len(listing) == 1


def test_reimport_updates_an_edited_note_instead_of_duplicating(db_client, storage):
    body = register(db_client, "update@example.com")
    token, wid = body["access_token"], body["workspace_id"]
    upload_backup(db_client, token, wid, pwa_backup([{"id": "n1", "title": "One", "folder": "", "content": "v1"}]))
    changed = upload_backup(
        db_client, token, wid, pwa_backup([{"id": "n1", "title": "One renamed", "folder": "work", "content": "v2"}])
    ).json()
    assert changed["notes_updated"] == 1
    listing = db_client.get(f"/api/v1/workspaces/{wid}/notes", headers=auth(token)).json()["items"]
    assert len(listing) == 1 and listing[0]["title"] == "One renamed" and listing[0]["folder"] == "work"


def test_version_1_backup_without_files_imports(db_client, storage):
    body = register(db_client, "v1@example.com")
    payload = {"app": "mindcraft", "version": 1, "notes": [{"id": "old1", "title": "Old", "folder": "", "content": "text"}]}
    response = upload_backup(db_client, body["access_token"], body["workspace_id"], payload)
    assert response.status_code == 200
    assert response.json()["notes_created"] == 1


def test_export_produces_the_app_shape_and_round_trips(db_client, storage):
    source = register(db_client, "source@example.com")
    token, wid = source["access_token"], source["workspace_id"]
    note = db_client.post(
        f"/api/v1/workspaces/{wid}/notes",
        json={"title": "Groceries", "body": "milk #errand", "folder": "home"},
        headers=auth(token),
    ).json()
    uploaded = db_client.post(
        f"/api/v1/notes/{note['id']}/attachments",
        files={"file": ("photo.png", PNG, "image/png")},
        headers=auth(token),
    ).json()

    exported = db_client.get(f"/api/v1/workspaces/{wid}/export", headers=auth(token))
    assert exported.status_code == 200
    assert exported.headers["content-disposition"].startswith("attachment;")
    payload = exported.json()
    assert payload["app"] == "mindcraft" and payload["version"] == 2
    assert payload["folders"] == ["home"]
    assert payload["notes"][0]["content"] == "milk #errand"
    assert isinstance(payload["notes"][0]["created"], int)
    assert base64.b64decode(payload["files"][0]["data"]) == PNG

    target = register(db_client, "target@example.com")
    imported = upload_backup(db_client, target["access_token"], target["workspace_id"], payload)
    assert imported.status_code == 200, imported.text
    assert imported.json()["notes_created"] == 1 and imported.json()["attachments_created"] == 1

    again = db_client.get(f"/api/v1/workspaces/{target['workspace_id']}/export", headers=auth(target["access_token"])).json()
    assert [n["id"] for n in again["notes"]] == [n["id"] for n in payload["notes"]]
    assert [n["title"] for n in again["notes"]] == [n["title"] for n in payload["notes"]]
    assert [n["content"] for n in again["notes"]] == [n["content"] for n in payload["notes"]]
    assert [hashlib.sha256(base64.b64decode(f["data"])).hexdigest() for f in again["files"]] == [
        hashlib.sha256(base64.b64decode(f["data"])).hexdigest() for f in payload["files"]
    ]
    assert uploaded["sha256"] == hashlib.sha256(PNG).hexdigest()


def test_a_file_that_is_not_a_backup_is_refused(db_client, storage):
    body = register(db_client, "notbackup@example.com")
    token, wid = body["access_token"], body["workspace_id"]
    assert upload_backup(db_client, token, wid, {"app": "something-else", "version": 2, "notes": []}).status_code == 422
    assert upload_backup(db_client, token, wid, b"not json at all").status_code == 422
    bad_note = pwa_backup([{"title": "no id", "folder": "", "content": "x"}])
    assert upload_backup(db_client, token, wid, bad_note).status_code == 422
    bad_b64 = pwa_backup([{"id": "a", "title": "A", "folder": "", "content": ""}], files=[{"id": "f", "name": "x.png", "data": "!!!not base64!!!"}])
    assert upload_backup(db_client, token, wid, bad_b64).status_code == 422


def test_another_users_workspace_cannot_be_exported_or_imported(db_client, storage):
    alice = register(db_client, "backup-alice@example.com")
    bob = register(db_client, "backup-bob@example.com")
    assert db_client.get(f"/api/v1/workspaces/{alice['workspace_id']}/export", headers=auth(bob["access_token"])).status_code == 403
    response = upload_backup(
        db_client, bob["access_token"], alice["workspace_id"], pwa_backup([{"id": "x", "title": "X", "folder": "", "content": ""}])
    )
    assert response.status_code == 403


def fixture(name: str) -> dict:
    """A backup exactly as the app writes it. The same files are read by the app's own parser in
    lib/backup.test.ts, so a change to one side that the other cannot read fails there too."""
    return json.loads((FIXTURES / name).read_text())


def test_a_version_3_backup_imports_and_says_the_history_was_not_kept(db_client, storage):
    body = register(db_client, "v3@example.com")
    token, wid = body["access_token"], body["workspace_id"]

    response = upload_backup(db_client, token, wid, fixture("backup-v3.json"))
    assert response.status_code == 200, response.text
    result = response.json()
    assert result["version"] == 3
    assert result["notes_created"] == 2
    assert result["attachments_created"] == 1
    # The history is in the file and is not stored here. Saying so is the point: a silent drop would
    # leave the person believing the server holds the versions their phone had.
    assert result["revisions_not_imported"] == 3
    assert result["settings_not_imported"] is False
    assert result["not_imported"] == ["version history"]


def test_a_version_4_backup_imports_and_reports_history_and_preferences(db_client, storage):
    body = register(db_client, "v4@example.com")
    token, wid = body["access_token"], body["workspace_id"]

    response = upload_backup(db_client, token, wid, fixture("backup-v4.json"))
    assert response.status_code == 200, response.text
    result = response.json()
    assert result["version"] == 4
    assert result["notes_created"] == 2
    assert result["attachments_created"] == 1
    assert result["revisions_not_imported"] == 3
    assert result["settings_not_imported"] is True
    assert result["not_imported"] == ["version history", "preferences"]

    # The notes themselves arrived, with the attachment reference intact.
    listing = db_client.get(f"/api/v1/workspaces/{wid}/notes", headers=auth(token))
    assert listing.status_code == 200, listing.text
    titles = {note["title"] for note in listing.json()["items"]}
    assert {"Groceries", "Reading list"} <= titles


def test_a_backup_with_nothing_to_leave_behind_says_so(db_client, storage):
    # A version 4 file written by a device with no history and default preferences carries both fields
    # and nothing in them. Reporting "version history" then would be a claim about a file that has none.
    body = register(db_client, "empty@example.com")
    token, wid = body["access_token"], body["workspace_id"]
    backup = pwa_backup(
        [{"id": "abc123", "title": "One", "folder": "", "content": "x", "created": 1764892800000, "updated": 1764892800000}],
        version=4,
    )
    backup["revisions"] = {}
    backup["settings"] = {}

    result = upload_backup(db_client, token, wid, backup).json()
    assert result["revisions_not_imported"] == 0
    assert result["settings_not_imported"] is True
    assert result["not_imported"] == ["preferences"]


def test_a_version_5_backup_is_refused(db_client, storage):
    body = register(db_client, "v5@example.com")
    token, wid = body["access_token"], body["workspace_id"]
    response = upload_backup(db_client, token, wid, pwa_backup([], version=5))
    assert response.status_code == 422, response.text
    assert response.json()["error"]["code"] == "invalid_input"
