"""S6.1 upload validation and S6.2 download headers, against a real database and disk."""
from __future__ import annotations

import hashlib

import pytest

from api.core.config import get_settings
from tests.helpers import auth, register

PNG = b"\x89PNG\r\n\x1a\n" + b"\x00" * 64


@pytest.fixture
def storage(tmp_path, monkeypatch):
    root = tmp_path / "files"
    monkeypatch.setenv("STORAGE_DIR", str(root))
    monkeypatch.setenv("MAX_UPLOAD_MB", "25")
    get_settings.cache_clear()
    yield root
    get_settings.cache_clear()


def make_note(client, token, workspace_id):
    response = client.post(
        f"/api/v1/workspaces/{workspace_id}/notes",
        json={"title": "With files", "body": "attachments"},
        headers=auth(token),
    )
    assert response.status_code == 201, response.text
    return response.json()


def upload(client, token, note_id, filename, data, mime="application/octet-stream"):
    return client.post(
        f"/api/v1/notes/{note_id}/attachments",
        files={"file": (filename, data, mime)},
        headers=auth(token),
    )


def test_upload_stores_bytes_and_metadata(db_client, storage):
    body = register(db_client, "upload@example.com")
    note = make_note(db_client, body["access_token"], body["workspace_id"])
    response = upload(db_client, body["access_token"], note["id"], "photo.png", PNG)
    assert response.status_code == 201, response.text
    meta = response.json()
    assert meta["mime_type"] == "image/png"
    assert meta["byte_size"] == len(PNG)
    assert meta["sha256"] == hashlib.sha256(PNG).hexdigest()
    stored = list(storage.rglob(meta["sha256"]))
    assert len(stored) == 1 and stored[0].read_bytes() == PNG


def test_oversized_file_is_413(db_client, storage, monkeypatch):
    body = register(db_client, "toobig@example.com")
    note = make_note(db_client, body["access_token"], body["workspace_id"])
    monkeypatch.setattr(get_settings(), "max_upload_mb", 1)
    too_big = PNG + b"\x00" * (1024 * 1024)
    response = upload(db_client, body["access_token"], note["id"], "big.png", too_big)
    assert response.status_code == 413
    assert response.json()["error"]["code"] == "payload_too_large"


def test_wrong_magic_bytes_are_422(db_client, storage):
    body = register(db_client, "badmagic@example.com")
    note = make_note(db_client, body["access_token"], body["workspace_id"])
    response = upload(db_client, body["access_token"], note["id"], "photo.png", b"not an image at all")
    assert response.status_code == 422
    assert response.json()["error"]["code"] == "unsupported_type"


def test_duplicate_content_is_stored_once_and_referenced_twice(db_client, storage):
    body = register(db_client, "dupe@example.com")
    token = body["access_token"]
    first_note = make_note(db_client, token, body["workspace_id"])
    second_note = make_note(db_client, token, body["workspace_id"])
    one = upload(db_client, token, first_note["id"], "a.png", PNG).json()
    two = upload(db_client, token, second_note["id"], "b.png", PNG).json()
    assert one["sha256"] == two["sha256"]
    files = [path for path in storage.rglob("*") if path.is_file()]
    assert len(files) == 1
    with_storage = db_client.get(f"/api/v1/notes/{second_note['id']}", headers=auth(token)).json()
    assert len(with_storage["attachments"]) == 1


def test_download_is_an_attachment_with_nosniff(db_client, storage):
    body = register(db_client, "download@example.com")
    token = body["access_token"]
    note = make_note(db_client, token, body["workspace_id"])
    meta = upload(db_client, token, note["id"], "notes.md", b"# hello\n", "text/markdown").json()
    response = db_client.get(meta["url"], headers=auth(token))
    assert response.status_code == 200
    assert response.headers["content-disposition"].startswith("attachment;")
    assert response.headers["x-content-type-options"] == "nosniff"
    assert response.content == b"# hello\n"


def test_html_is_refused_outright_so_it_can_never_be_rendered(db_client, storage):
    body = register(db_client, "html@example.com")
    note = make_note(db_client, body["access_token"], body["workspace_id"])
    response = upload(db_client, body["access_token"], note["id"], "page.html", b"<script>alert(1)</script>", "text/html")
    assert response.status_code == 422
    assert response.json()["error"]["code"] == "unsupported_type"


def test_delete_is_soft_then_purge_removes_the_bytes(db_client, storage):
    body = register(db_client, "deletefile@example.com")
    token = body["access_token"]
    note = make_note(db_client, token, body["workspace_id"])
    meta = upload(db_client, token, note["id"], "photo.png", PNG).json()
    assert db_client.delete(meta["url"], headers=auth(token)).status_code == 204
    assert db_client.get(meta["url"], headers=auth(token)).status_code == 404
    assert db_client.delete(f"{meta['url']}?purge=true", headers=auth(token)).status_code == 204
    assert [path for path in storage.rglob("*") if path.is_file()] == []


def test_purge_keeps_bytes_that_another_attachment_still_uses(db_client, storage):
    body = register(db_client, "shared@example.com")
    token = body["access_token"]
    note = make_note(db_client, token, body["workspace_id"])
    one = upload(db_client, token, note["id"], "a.png", PNG).json()
    two = upload(db_client, token, note["id"], "b.png", PNG).json()
    assert db_client.delete(f"{one['url']}?purge=true", headers=auth(token)).status_code == 204
    assert [path for path in storage.rglob("*") if path.is_file()]
    assert db_client.get(two["url"], headers=auth(token)).status_code == 200


def test_another_users_attachment_is_403(db_client, storage):
    alice = register(db_client, "att-alice@example.com")
    bob = register(db_client, "att-bob@example.com")
    note = make_note(db_client, alice["access_token"], alice["workspace_id"])
    meta = upload(db_client, alice["access_token"], note["id"], "photo.png", PNG).json()
    assert db_client.get(meta["url"], headers=auth(bob["access_token"])).status_code == 403
    assert db_client.delete(meta["url"], headers=auth(bob["access_token"])).status_code == 403
