"""Byte deletion that happens only after the rows are committed.

A row pointing at missing bytes is data loss the user sees; bytes with no row are dead weight
that can be swept later. So the order is always: delete the rows, commit, then delete the bytes.
A failed byte delete is recorded so it can be retried instead of vanishing with the exception.
"""
from __future__ import annotations

import logging
import uuid

from sqlalchemy.orm import Session

from api.db.models import OrphanedFile
from api.services.storage import StorageError, delete_bytes

logger = logging.getLogger("mindcraft.purge")


def delete_bytes_after_commit(session: Session, keys: set[str], workspace_id: uuid.UUID | None) -> list[str]:
    """Call only after the rows are committed. Returns the keys that could not be deleted."""
    failed: list[str] = []
    for key in keys:
        try:
            delete_bytes(key)
        except (StorageError, OSError) as exc:
            logger.error("stored bytes left behind for %s: %s", key, exc)
            failed.append(key)
            row = session.get(OrphanedFile, key)
            if row is None:
                session.add(
                    OrphanedFile(
                        storage_key=key,
                        workspace_id=workspace_id,
                        attempts=1,
                        last_error=str(exc)[:500],
                    )
                )
            else:
                row.attempts = row.attempts + 1
                row.last_error = str(exc)[:500]
    if failed:
        session.commit()
    return failed
