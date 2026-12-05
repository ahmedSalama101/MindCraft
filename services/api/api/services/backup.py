"""The PWA backup format, read and written by the server.

The app's own export (lib/backup.ts) is the contract: `{app: "mindcraft", version, exported, notes,
folders, files}`, where a note is `{id, title, folder, content, created, updated}` in epoch
milliseconds and a file is `{id, name, type, size, data}` with base64 bytes. A note body refers to
an attachment as `attach:<file id>`, so file ids survive the round trip.

The app writes version 4 today: version 3 added `revisions` (the device's local version history, keyed
by note id) and version 4 added `settings` (the device's preferences). This server stores neither yet -
storing them is a product decision, not a parsing one - so an import reads them only far enough to say
what it did not keep, in `revisions_not_imported`, `settings_not_imported` and `not_imported`. A field
this server does not store must never be dropped silently.

Import is idempotent by note id: the PWA id is kept as `external_id`, so importing the same backup
twice updates notes instead of duplicating them.
"""
from __future__ import annotations

import base64
import binascii
from datetime import UTC, datetime

from sqlalchemy import select
from sqlalchemy.orm import Session

from api.core.errors import Invalid
from api.db.models import Attachment, Note, Workspace
from api.services.filetypes import clean_filename, sniff
from api.services.notes_sync import resolve_title, retitle_links, sync_links, sync_tags
from api.services.storage import StorageError, put_bytes, read_bytes, sha256_of

BACKUP_APP = "mindcraft"
BACKUP_VERSION = 2
# Versions 3 and 4 carry two fields this server does not store yet (see the module docstring). They are
# accepted so a backup taken on a phone imports here at all; the import says what it left behind.
SUPPORTED_VERSIONS = (1, 2, 3, 4)
MAX_IMPORT_BYTES = 300 * 1024 * 1024
MAX_NOTES = 20_000
MAX_FILES = 5_000
MAX_ATTACHMENT_BYTES = 25 * 1024 * 1024


def _ms(value: datetime) -> int:
    return int(value.timestamp() * 1000)


def _from_ms(value: object, fallback: datetime) -> datetime:
    if isinstance(value, (int, float)) and value > 0:
        try:
            return datetime.fromtimestamp(float(value) / 1000, tz=UTC)
        except (OverflowError, OSError, ValueError):
            return fallback
    return fallback


def external_note_id(note: Note) -> str:
    return note.external_id or str(note.id)


def external_file_id(row: Attachment) -> str:
    return row.external_id or str(row.id)


def build_backup(session: Session, workspace: Workspace) -> dict:
    notes = session.scalars(
        select(Note)
        .where(Note.workspace_id == workspace.id, Note.deleted_at.is_(None))
        .order_by(Note.created_at, Note.id)
    ).all()
    attachments = session.scalars(
        select(Attachment)
        .where(Attachment.workspace_id == workspace.id, Attachment.deleted_at.is_(None))
        .order_by(Attachment.created_at, Attachment.id)
    ).all()

    files = []
    missing = 0
    for row in attachments:
        try:
            data = read_bytes(row.storage_key)
        except StorageError:
            missing += 1
            continue
        files.append(
            {
                "id": external_file_id(row),
                "name": row.filename,
                "type": row.mime_type,
                "size": len(data),
                "data": base64.b64encode(data).decode("ascii"),
            }
        )

    return {
        "app": BACKUP_APP,
        "version": BACKUP_VERSION,
        "exported": datetime.now(UTC).isoformat().replace("+00:00", "Z"),
        "notes": [
            {
                "id": external_note_id(note),
                "title": note.title,
                "folder": note.folder,
                "content": note.body,
                "created": _ms(note.created_at),
                "updated": _ms(note.updated_at),
            }
            for note in notes
        ],
        "folders": sorted({note.folder for note in notes if note.folder}),
        "files": files,
        "missing_files": missing,
    }


def _clean_note(raw: object, index: int) -> dict:
    if not isinstance(raw, dict):
        raise Invalid(f"Note {index} is not an object")
    note_id = raw.get("id")
    title = raw.get("title")
    content = raw.get("content", "")
    folder = raw.get("folder", "")
    if not isinstance(note_id, str) or not note_id.strip():
        raise Invalid(f"Note {index} has no id")
    if not isinstance(title, str) or not title.strip():
        raise Invalid(f"Note {index} has no title")
    if not isinstance(content, str):
        raise Invalid(f"Note {index} has content that is not text")
    if not isinstance(folder, str):
        raise Invalid(f"Note {index} has a folder that is not text")
    if len(content) > 500_000:
        raise Invalid(f"Note {index} is larger than the 500k character limit")
    return {
        "id": note_id.strip()[:200],
        "title": title.strip()[:500],
        "content": content,
        "folder": folder.strip()[:500],
        "created": raw.get("created"),
        "updated": raw.get("updated"),
    }


def _decode_file(raw: object, index: int) -> tuple[str, str, str, bytes] | None:
    if not isinstance(raw, dict):
        raise Invalid(f"File {index} is not an object")
    file_id = raw.get("id")
    name = raw.get("name")
    data = raw.get("data")
    if not isinstance(file_id, str) or not file_id.strip():
        raise Invalid(f"File {index} has no id")
    if not isinstance(name, str) or not name.strip():
        raise Invalid(f"File {index} has no name")
    if data is None:
        return None  # version 1 backups carry no bytes
    if not isinstance(data, str):
        raise Invalid(f"File {index} has data that is not text")
    try:
        decoded = base64.b64decode(data, validate=True)
    except (binascii.Error, ValueError) as exc:
        raise Invalid(f"File {index} is not valid base64") from exc
    if len(decoded) > MAX_ATTACHMENT_BYTES:
        raise Invalid(f"File {index} is larger than the 25 MB attachment limit")
    detected = sniff(decoded, clean_filename(name))
    if detected is None:
        return None
    return file_id.strip()[:200], clean_filename(name), detected, decoded


def not_imported_report(payload: dict) -> dict:
    """What the file carried that this server does not store, said in the import's own response.

    Counted from the payload rather than assumed from the version number: a version 4 file written by a
    device with no history and default preferences carries both fields and nothing in them, and reporting
    "version history" there would be a claim about a file that has none. A field that is present but not
    the shape this server expects is still something it did not keep, never something it kept: a history
    that is a list, or preferences that are a string, are reported here even though neither can be counted.
    `null` is how JSON says the file carried nothing in that place, so it is not reported.
    """
    revisions = payload.get("revisions")
    revisions_not_imported = 0
    history_present = "revisions" in payload and revisions is not None
    if isinstance(revisions, dict):
        entries_lists = [entries for entries in revisions.values() if isinstance(entries, list)]
        revisions_not_imported = sum(len(entries) for entries in entries_lists)
        # A map this server can count says nothing by itself; a map with an entry it cannot read is history
        # it did not keep, even when it can count none of it.
        history_present = revisions_not_imported > 0 or len(entries_lists) != len(revisions)
    settings = payload.get("settings")
    settings_not_imported = "settings" in payload and settings is not None
    not_imported: list[str] = []
    if history_present:
        not_imported.append("version history")
    if settings_not_imported:
        not_imported.append("preferences")
    return {
        "revisions_not_imported": revisions_not_imported,
        "settings_not_imported": settings_not_imported,
        "not_imported": not_imported,
    }


def import_backup(session: Session, workspace: Workspace, payload: object) -> dict:
    if not isinstance(payload, dict):
        raise Invalid("The backup is not a JSON object")
    if payload.get("app") != BACKUP_APP:
        raise Invalid("That file is not a MindCraft backup")
    version = payload.get("version", 1)
    if not isinstance(version, int) or version not in SUPPORTED_VERSIONS:
        raise Invalid(f"Backup version {version} is not supported")
    raw_notes = payload.get("notes", [])
    raw_files = payload.get("files", []) or []
    if not isinstance(raw_notes, list) or not isinstance(raw_files, list):
        raise Invalid("The backup has notes or files in the wrong shape")
    if len(raw_notes) > MAX_NOTES or len(raw_files) > MAX_FILES:
        raise Invalid("That backup has more notes or files than an import accepts")

    now = datetime.now(UTC)
    stats = {
        "version": version,
        "notes_created": 0,
        "notes_updated": 0,
        "notes_unchanged": 0,
        "attachments_created": 0,
        "attachments_skipped": 0,
        "files_without_bytes": 0,
    }

    for index, raw in enumerate(raw_notes):
        clean = _clean_note(raw, index)
        existing = session.scalar(
            select(Note).where(Note.workspace_id == workspace.id, Note.external_id == clean["id"])
        )
        created_at = _from_ms(clean["created"], now)
        updated_at = _from_ms(clean["updated"], created_at)
        if existing is None:
            note = Note(
                workspace_id=workspace.id,
                title=clean["title"],
                body=clean["content"],
                folder=clean["folder"],
                external_id=clean["id"],
                created_at=created_at,
                updated_at=updated_at,
            )
            session.add(note)
            session.flush()
            sync_tags(session, note)
            sync_links(session, note)
            resolve_title(session, workspace.id, note.title, note.id)
            stats["notes_created"] += 1
            continue
        unchanged = (
            existing.title == clean["title"]
            and existing.body == clean["content"]
            and existing.folder == clean["folder"]
        )
        if unchanged:
            stats["notes_unchanged"] += 1
            continue
        previous_title = existing.title
        existing.title = clean["title"]
        existing.body = clean["content"]
        existing.folder = clean["folder"]
        existing.revision = existing.revision + 1
        existing.updated_at = updated_at
        sync_tags(session, existing)
        sync_links(session, existing)
        if previous_title != existing.title:
            retitle_links(session, existing, previous_title)
            resolve_title(session, workspace.id, existing.title, existing.id)
        stats["notes_updated"] += 1

    for index, raw in enumerate(raw_files):
        decoded = _decode_file(raw, index)
        if decoded is None:
            stats["attachments_skipped"] += 1
            if isinstance(raw, dict) and raw.get("data") is None:
                stats["files_without_bytes"] += 1
            continue
        file_id, name, mime, data = decoded
        already = session.scalar(
            select(Attachment).where(
                Attachment.workspace_id == workspace.id, Attachment.external_id == file_id
            )
        )
        if already is not None:
            stats["attachments_skipped"] += 1
            continue
        digest = sha256_of(data)
        key = put_bytes(data, digest)
        session.add(
            Attachment(
                workspace_id=workspace.id,
                note_id=None,
                filename=name,
                mime_type=mime,
                byte_size=len(data),
                sha256=digest,
                storage_key=key,
                external_id=file_id,
            )
        )
        stats["attachments_created"] += 1

    stats.update(not_imported_report(payload))

    session.commit()
    return stats
