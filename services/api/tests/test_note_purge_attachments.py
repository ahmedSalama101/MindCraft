"""B8: a hard purge of a note removes its attachment rows and any bytes nothing else uses."""
from __future__ import annotations

from sqlalchemy import text

from tests.helpers import auth, register
from tests.test_attachments import PNG, make_note, storage, upload  # noqa: F401


def _files(root):
    return [path for path in root.rglob("*") if path.is_file()]


def _rows(engine, ids):
    with engine.connect() as connection:
        return connection.execute(
            text("select count(*) from attachments where id = any(cast(:ids as uuid[]))"), {"ids": ids}
        ).scalar()


def test_purging_a_note_deletes_its_attachment_rows_and_bytes(db_client, db_engine, storage):  # noqa: F811
    user = register(db_client, "purge-files@example.com")
    note = make_note(db_client, user["access_token"], user["workspace_id"])
    first = upload(db_client, user["access_token"], note["id"], "a.png", PNG).json()
    second = upload(db_client, user["access_token"], note["id"], "b.png", PNG + b"\x01").json()
    assert len(_files(storage)) == 2

    purged = db_client.delete(
        f"/api/v1/notes/{note['id']}?purge=true",
        headers={**auth(user["access_token"]), "If-Match": str(note["revision"])},
    )
    assert purged.status_code == 204
    assert _rows(db_engine, [first["id"], second["id"]]) == 0
    assert _files(storage) == []
    assert db_client.get(f"/api/v1/attachments/{first['id']}", headers=auth(user["access_token"])).status_code == 404


def test_purge_keeps_bytes_another_notes_attachment_still_uses(db_client, db_engine, storage):  # noqa: F811
    user = register(db_client, "purge-shared@example.com")
    note_a = make_note(db_client, user["access_token"], user["workspace_id"])
    note_b = make_note(db_client, user["access_token"], user["workspace_id"])
    upload(db_client, user["access_token"], note_a["id"], "same.png", PNG)
    kept = upload(db_client, user["access_token"], note_b["id"], "same.png", PNG).json()
    assert len(_files(storage)) == 1

    assert (
        db_client.delete(
            f"/api/v1/notes/{note_a['id']}?purge=true",
            headers={**auth(user["access_token"]), "If-Match": str(note_a["revision"])},
        ).status_code
        == 204
    )
    assert len(_files(storage)) == 1
    assert db_client.get(f"/api/v1/attachments/{kept['id']}", headers=auth(user["access_token"])).status_code == 200


def test_purge_also_removes_soft_deleted_attachments_of_the_note(db_client, db_engine, storage):  # noqa: F811
    user = register(db_client, "purge-soft@example.com")
    note = make_note(db_client, user["access_token"], user["workspace_id"])
    attachment = upload(db_client, user["access_token"], note["id"], "a.png", PNG).json()
    assert db_client.delete(f"/api/v1/attachments/{attachment['id']}", headers=auth(user["access_token"])).status_code == 204
    assert (
        db_client.delete(
            f"/api/v1/notes/{note['id']}?purge=true",
            headers={**auth(user["access_token"]), "If-Match": str(note["revision"])},
        ).status_code
        == 204
    )
    assert _rows(db_engine, [attachment["id"]]) == 0
    assert _files(storage) == []
