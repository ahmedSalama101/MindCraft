"""B8: purge must never leave a committed row pointing at bytes it already deleted."""
from __future__ import annotations

import pytest
from sqlalchemy.orm import Session

from api.db.models import Attachment
from api.services.storage import StorageError, read_bytes
from tests.helpers import auth, register

PNG = b"\x89PNG\r\n\x1a\n" + b"0" * 64


def _byte_deleters():
    """Whichever module actually calls delete_bytes on this revision, so the test survives a refactor."""
    modules = []
    import api.routers.notes as notes_router

    if hasattr(notes_router, "delete_bytes"):
        modules.append(notes_router)
    try:
        from api.services import purge as purge_module

        if hasattr(purge_module, "delete_bytes"):
            modules.append(purge_module)
    except ImportError:
        pass
    return modules


def _note_with_files(client, token, ws, count=2):
    note = client.post(
        f"/api/v1/workspaces/{ws}/notes", json={"title": "with files", "body": "b"}, headers=auth(token)
    ).json()
    ids = []
    for index in range(count):
        upload = client.post(
            f"/api/v1/notes/{note['id']}/attachments",
            files={"file": (f"shot{index}.png", PNG + bytes([index]), "image/png")},
            headers=auth(token),
        )
        assert upload.status_code == 201, upload.text
        ids.append(upload.json()["id"])
    return note, ids


def test_a_failed_byte_delete_never_leaves_a_row_pointing_at_nothing(db_client, db_engine):
    owner = register(db_client, "purge-order@example.com")
    ws = owner["workspace_id"]
    note, ids = _note_with_files(db_client, owner["access_token"], ws)
    with Session(db_engine) as session:
        keys = [row.storage_key for row in session.query(Attachment).all()]
    assert len(keys) == 2
    calls = {"n": 0}
    targets = [(module, "delete_bytes") for module in _byte_deleters()]
    originals = [(module, name, getattr(module, name)) for module, name in targets]

    def failing(key):
        calls["n"] += 1
        if calls["n"] == 2:
            raise StorageError("simulated storage outage")
        return originals[0][2](key)

    for module, name in targets:
        setattr(module, name, failing)
    try:
        response = db_client.delete(f"/api/v1/notes/{note['id']}?purge=true", headers={**auth(owner["access_token"]), "If-Match": str(note["revision"])})
    finally:
        for module, name, real in originals:
            setattr(module, name, real)
    assert response.status_code == 204
    for attachment_id in ids:
        assert (
            db_client.get(f"/api/v1/attachments/{attachment_id}", headers=auth(owner["access_token"])).status_code == 404
        )
    from api.db.models import OrphanedFile

    with Session(db_engine) as session:
        left = session.query(OrphanedFile).all()
    assert len(left) == 1
    assert left[0].storage_key in keys
    assert left[0].attempts == 1
    assert "simulated storage outage" in (left[0].last_error or "")


def test_a_successful_purge_removes_the_bytes_and_records_nothing(db_client, db_engine):
    owner = register(db_client, "purge-clean@example.com")
    ws = owner["workspace_id"]
    note, _ = _note_with_files(db_client, owner["access_token"], ws, count=1)
    with Session(db_engine) as session:
        key = session.query(Attachment).one().storage_key
    assert (
        db_client.delete(f"/api/v1/notes/{note['id']}?purge=true", headers={**auth(owner["access_token"]), "If-Match": str(note["revision"])}).status_code
        == 204
    )
    with pytest.raises(StorageError):
        read_bytes(key)
    from api.db.models import OrphanedFile

    with Session(db_engine) as session:
        assert session.query(OrphanedFile).count() == 0
