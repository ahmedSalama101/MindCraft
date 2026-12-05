"""B4: a soft delete is a change, so updated_at has to move with the revision."""
from __future__ import annotations

import time

from sqlalchemy import text

from tests.helpers import auth, register
from tests.test_notes import create_note


def _row(engine, note_id):
    with engine.connect() as connection:
        return connection.execute(
            text("select updated_at, deleted_at, revision from notes where id = :id"), {"id": note_id}
        ).one()


def test_soft_delete_moves_updated_at_with_the_revision(db_client, db_engine):
    user = register(db_client, "softdel-ts@example.com")
    note = create_note(db_client, user, user["workspace_id"])
    before = _row(db_engine, note["id"])
    time.sleep(0.05)
    assert db_client.delete(f"/api/v1/notes/{note['id']}", headers=auth(user["access_token"])).status_code == 204
    after = _row(db_engine, note["id"])
    assert after.revision == before.revision + 1
    assert after.updated_at > before.updated_at
    assert after.updated_at == after.deleted_at


def test_restore_also_moves_updated_at(db_client, db_engine):
    user = register(db_client, "restore-ts@example.com")
    note = create_note(db_client, user, user["workspace_id"])
    db_client.delete(f"/api/v1/notes/{note['id']}", headers=auth(user["access_token"]))
    deleted = _row(db_engine, note["id"])
    time.sleep(0.05)
    assert db_client.post(f"/api/v1/notes/{note['id']}/restore", headers=auth(user["access_token"])).status_code == 200
    restored = _row(db_engine, note["id"])
    assert restored.updated_at > deleted.updated_at
    assert restored.revision == deleted.revision + 1
