"""Notes: create, read, list, update with If-Match revision checks, soft delete, restore.

Every route resolves access through require_note() or require_workspace(), so a note is only
visible to members of its workspace. Revisions are the concurrency contract: an update must say
which revision it is based on, and a stale one is refused with 409 and the current note.
"""
from __future__ import annotations

import base64
import uuid
from datetime import UTC, datetime

from fastapi import APIRouter, Depends, Header, Query, Response, status
from sqlalchemy import or_, select, update
from sqlalchemy.orm import Session

from api.core.audit import record
from api.core.deps import NoteAccess, WorkspaceAccess, require_note, require_workspace
from api.core.errors import AppError, Conflict, Invalid
from api.db.base import get_session
from api.db.models import Attachment, Link, Note, NoteTag, Tag
from api.schemas.notes import (
    AttachmentOut,
    LinkOut,
    NoteCreate,
    NoteDetail,
    NoteListOut,
    NoteOut,
    NotePatch,
    NoteSummary,
)
from api.services.markup import clean_explicit_tags
from api.services.notes_sync import resolve_title, retitle_links, sync_links, sync_tags
from api.services.purge import delete_bytes_after_commit
from api.services.retrieval import index_note_safe

router = APIRouter(tags=["notes"])

MAX_LIMIT = 200
DEFAULT_LIMIT = 50


def _encode_cursor(note: Note) -> str:
    raw = f"{note.updated_at.isoformat()}|{note.id}"
    return base64.urlsafe_b64encode(raw.encode()).decode()


def _decode_cursor(cursor: str) -> tuple[datetime, uuid.UUID]:
    try:
        raw = base64.urlsafe_b64decode(cursor.encode()).decode()
        stamp, note_id = raw.split("|", 1)
        return datetime.fromisoformat(stamp), uuid.UUID(note_id)
    except Exception as exc:
        raise Invalid("Cursor is not valid") from exc


def _revision_from_if_match(value: str | None) -> int:
    if value is None or not value.strip():
        raise AppError(
            "Send the note revision in the If-Match header",
            code="precondition_required",
            status_code=428,
        )
    cleaned = value.strip()
    if cleaned.startswith("W/"):
        cleaned = cleaned[2:].strip()
    cleaned = cleaned.strip('"')
    try:
        return int(cleaned)
    except ValueError as exc:
        raise Invalid("If-Match must be a note revision number") from exc


def _out(note: Note) -> NoteOut:
    return NoteOut(
        id=note.id,
        workspace_id=note.workspace_id,
        title=note.title,
        body=note.body,
        folder=note.folder,
        properties=note.properties or {},
        pinned=note.pinned,
        revision=note.revision,
        created_at=note.created_at,
        updated_at=note.updated_at,
    )


def _tags_for(session: Session, note_ids: list[uuid.UUID]) -> dict[uuid.UUID, list[str]]:
    if not note_ids:
        return {}
    rows = session.execute(
        select(NoteTag.note_id, Tag.name)
        .join(Tag, Tag.id == NoteTag.tag_id)
        .where(NoteTag.note_id.in_(note_ids))
        .order_by(Tag.name)
    ).all()
    tags: dict[uuid.UUID, list[str]] = {note_id: [] for note_id in note_ids}
    for note_id, name in rows:
        tags[note_id].append(name)
    return tags


def _detail(session: Session, note: Note) -> NoteDetail:
    tags = _tags_for(session, [note.id]).get(note.id, [])
    links = session.scalars(
        select(Link).where(Link.source_note_id == note.id).order_by(Link.target_title)
    ).all()
    backlinks = session.scalars(
        select(Link).where(Link.target_note_id == note.id).order_by(Link.created_at)
    ).all()
    attachments = session.scalars(
        select(Attachment)
        .where(Attachment.note_id == note.id, Attachment.deleted_at.is_(None))
        .order_by(Attachment.created_at)
    ).all()
    return NoteDetail(
        **_out(note).model_dump(),
        tags=tags,
        links=[
            LinkOut(target_title=link.target_title, target_note_id=link.target_note_id, source_note_id=link.source_note_id)
            for link in links
        ],
        backlinks=[
            LinkOut(target_title=link.target_title, target_note_id=link.target_note_id, source_note_id=link.source_note_id)
            for link in backlinks
        ],
        attachments=[
            AttachmentOut(
                id=item.id,
                filename=item.filename,
                mime_type=item.mime_type,
                byte_size=item.byte_size,
                sha256=item.sha256,
            )
            for item in attachments
        ],
    )


@router.get("/workspaces/{workspace_id}/notes", response_model=NoteListOut)
def list_notes(
    access: WorkspaceAccess = Depends(require_workspace("viewer")),
    session: Session = Depends(get_session),
    folder: str | None = Query(default=None),
    tag: str | None = Query(default=None),
    q: str | None = Query(default=None, max_length=200),
    updated_after: datetime | None = Query(default=None),
    cursor: str | None = Query(default=None),
    limit: int = Query(default=DEFAULT_LIMIT, ge=1, le=MAX_LIMIT),
) -> NoteListOut:
    statement = select(Note).where(Note.workspace_id == access.workspace.id, Note.deleted_at.is_(None))
    if folder is not None:
        statement = statement.where(Note.folder == folder)
    if q:
        # autoescape so a typed % or _ means itself, not "anything"
        statement = statement.where(
            or_(Note.title.icontains(q, autoescape=True), Note.body.icontains(q, autoescape=True))
        )
    if updated_after is not None:
        statement = statement.where(Note.updated_at > updated_after)
    if tag:
        statement = statement.where(
            Note.id.in_(
                select(NoteTag.note_id).join(Tag, Tag.id == NoteTag.tag_id).where(Tag.name == tag)
            )
        )
    if cursor:
        stamp, note_id = _decode_cursor(cursor)
        statement = statement.where(or_(Note.updated_at < stamp, (Note.updated_at == stamp) & (Note.id < note_id)))
    statement = statement.order_by(Note.updated_at.desc(), Note.id.desc()).limit(limit + 1)

    rows = list(session.scalars(statement).all())
    next_cursor = None
    if len(rows) > limit:
        rows = rows[:limit]
        next_cursor = _encode_cursor(rows[-1])
    tags = _tags_for(session, [note.id for note in rows])
    return NoteListOut(
        items=[
            NoteSummary(
                id=note.id,
                title=note.title,
                folder=note.folder,
                pinned=note.pinned,
                revision=note.revision,
                created_at=note.created_at,
                updated_at=note.updated_at,
                tags=tags.get(note.id, []),
            )
            for note in rows
        ],
        next_cursor=next_cursor,
    )


@router.post("/workspaces/{workspace_id}/notes", response_model=NoteDetail, status_code=status.HTTP_201_CREATED)
def create_note(
    body: NoteCreate,
    access: WorkspaceAccess = Depends(require_workspace("editor")),
    session: Session = Depends(get_session),
) -> NoteDetail:
    note = Note(
        workspace_id=access.workspace.id,
        title=body.title,
        body=body.body,
        folder=body.folder,
        properties=body.properties,
        pinned=body.pinned,
        tags=clean_explicit_tags(body.tags),
    )
    session.add(note)
    session.flush()
    sync_tags(session, note)
    sync_links(session, note)
    resolve_title(session, note.workspace_id, note.title, note.id)
    record(
        session,
        "note.create",
        principal=access.principal,
        workspace_id=note.workspace_id,
        target_type="note",
        target_id=note.id,
    )
    session.commit()
    index_note_safe(session, note)
    return _detail(session, note)


@router.get("/notes/{note_id}", response_model=NoteDetail)
def get_note(
    access: NoteAccess = Depends(require_note("viewer")),
    session: Session = Depends(get_session),
) -> NoteDetail:
    return _detail(session, access.note)


@router.patch("/notes/{note_id}", response_model=NoteDetail)
def patch_note(
    body: NotePatch,
    access: NoteAccess = Depends(require_note("editor")),
    session: Session = Depends(get_session),
    if_match: str | None = Header(default=None, alias="If-Match"),
) -> NoteDetail:
    note = access.note
    expected = _revision_from_if_match(if_match)
    if expected != note.revision:
        raise Conflict(
            "This note changed since you loaded it",
            details={"current": _out(note).model_dump(mode="json")},
        )
    previous_title = note.title
    updates: dict[str, object] = {}
    if body.title is not None and body.title != note.title:
        updates["title"] = body.title
    if body.body is not None and body.body != note.body:
        updates["body"] = body.body
    if body.folder is not None and body.folder != note.folder:
        updates["folder"] = body.folder
    if body.properties is not None and body.properties != (note.properties or {}):
        updates["properties"] = body.properties
    if body.pinned is not None and body.pinned != note.pinned:
        updates["pinned"] = body.pinned
    cleaned_tags: list[str] | None = None
    if body.tags is not None:
        cleaned_tags = clean_explicit_tags(body.tags)
        if cleaned_tags != list(note.tags or []):
            updates["tags"] = cleaned_tags

    if updates:
        # One statement decides who wins: it matches only while the row still has the revision the
        # caller loaded. A second writer with the same base blocks on this row until the first
        # commits, then matches nothing and is told the note changed.
        claimed = session.execute(
            update(Note)
            .where(Note.id == note.id, Note.revision == expected, Note.deleted_at.is_(None))
            .values(revision=Note.revision + 1, updated_at=datetime.now(UTC))
        )
        if claimed.rowcount != 1:
            session.rollback()
            session.refresh(note)
            raise Conflict(
                "This note changed since you loaded it",
                details={"current": _out(note).model_dump(mode="json")},
            )
        session.refresh(note)
        for field, value in updates.items():
            setattr(note, field, value)

    if body.body is not None or body.tags is not None:
        sync_tags(session, note)
    if body.body is not None:
        sync_links(session, note)
    if note.title != previous_title:
        retitle_links(session, note, previous_title)
        resolve_title(session, note.workspace_id, note.title, note.id)
    if updates:
        record(
            session,
            "note.update",
            principal=access.principal,
            workspace_id=note.workspace_id,
            target_type="note",
            target_id=note.id,
            detail={"fields": sorted(updates)},
        )
        session.commit()
        index_note_safe(session, note)
    return _detail(session, note)


@router.delete("/notes/{note_id}", status_code=status.HTTP_204_NO_CONTENT)
def delete_note(
    access: NoteAccess = Depends(require_note("editor")),
    session: Session = Depends(get_session),
    purge: bool = Query(default=False),
    if_match: str | None = Header(default=None, alias="If-Match"),
) -> Response:
    note = access.note
    keys: set[str] = set()
    if purge:
        # Irreversible, so it carries the same compare-and-set as an edit: a stale client must not
        # destroy a note it never saw. A soft delete stays header-free because it is reversible.
        expected = _revision_from_if_match(if_match)
        if expected != note.revision:
            raise Conflict(
                "This note changed since you loaded it",
                details={"current": _out(note).model_dump(mode="json")},
            )
    if purge:
        # The note's files go with it. FK SET NULL would orphan the rows and their bytes.
        owned = session.scalars(select(Attachment).where(Attachment.note_id == note.id)).all()
        candidates = {row.storage_key for row in owned}
        for row in owned:
            session.delete(row)
        session.delete(note)
        session.flush()
        for key in candidates:
            # Bytes are shared by content hash across attachments; keep them while any row uses them.
            if session.scalar(select(Attachment.id).where(Attachment.storage_key == key).limit(1)) is None:
                keys.add(key)
    else:
        now = datetime.now(UTC)
        note.deleted_at = now
        note.updated_at = now
        note.revision = note.revision + 1
    record(
        session,
        "note.purge" if purge else "note.delete",
        principal=access.principal,
        workspace_id=note.workspace_id,
        target_type="note",
        target_id=note.id,
    )
    workspace_id = note.workspace_id
    session.commit()
    if keys:
        # Bytes go only after the rows are gone for good, so no committed row can point at nothing.
        delete_bytes_after_commit(session, keys, workspace_id)
    return Response(status_code=status.HTTP_204_NO_CONTENT)


@router.post("/notes/{note_id}/restore", response_model=NoteDetail)
def restore_note(
    access: NoteAccess = Depends(require_note("editor", allow_deleted=True)),
    session: Session = Depends(get_session),
) -> NoteDetail:
    note = access.note
    if note.deleted_at is not None:
        note.deleted_at = None
        note.revision = note.revision + 1
        note.updated_at = datetime.now(UTC)
        record(
            session,
            "note.restore",
            principal=access.principal,
            workspace_id=note.workspace_id,
            target_type="note",
            target_id=note.id,
        )
        session.commit()
    return _detail(session, note)


@router.get("/notes/{note_id}/backlinks", response_model=list[LinkOut])
def note_backlinks(
    access: NoteAccess = Depends(require_note("viewer")),
    session: Session = Depends(get_session),
) -> list[LinkOut]:
    rows = session.scalars(select(Link).where(Link.target_note_id == access.note.id).order_by(Link.created_at)).all()
    return [
        LinkOut(target_title=row.target_title, target_note_id=row.target_note_id, source_note_id=row.source_note_id)
        for row in rows
    ]
