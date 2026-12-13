"""Applying a batch of note deltas, and reading the change log a client catches up from.

The decision is a pure function (`decide`) so the rules can be tested without a database, and the
database part (`apply_delta`, `changes_since`) does nothing but carry out that decision. ADR-0030 is
the contract; this module is the one place it is enforced.

Two rules matter more than the code around them:

* A delta never overwrites a note it was not based on. A stale `base_revision` answers `conflict`
  with the server's copy, and the client keeps its own text as a second note. That is ADR-0004.
* A replayed delta is answered, not applied twice. `(client_id, base_revision)` is the replay key,
  so a phone that lost the response to a successful write does not create a second note.
"""
from __future__ import annotations

from dataclasses import dataclass
from datetime import UTC, datetime

from sqlalchemy import select, update
from sqlalchemy.orm import Session

from api.core.audit import record
from api.core.deps import Principal
from api.db.models import Note, NoteChange, Workspace
from api.schemas.sync import SyncChange, SyncDelta, SyncResult
from api.services.markup import clean_explicit_tags
from api.services.notes_sync import resolve_title, retitle_links, sync_links, sync_tags

OPS = frozenset({"upsert", "delete", "restore"})


@dataclass(frozen=True)
class NoteState:
    """What the decision needs to know about the note the server holds."""

    revision: int
    deleted: bool


@dataclass(frozen=True)
class Decision:
    kind: str  # "create" | "apply" | "conflict" | "rejected"
    reason: str = ""
    field: str | None = None


def decide(existing: NoteState | None, op: str, base_revision: int) -> Decision:
    """The whole rule, in one place, with no database in it.

    `create` and `apply` are the two ways a delta can land. `conflict` means the server will not
    touch the note and the client must resolve it. `rejected` means the delta itself is wrong and
    retrying it unchanged will keep failing.
    """
    if op not in OPS:
        return Decision("rejected", "Unknown operation", "op")
    if base_revision < 0:
        return Decision("rejected", "base_revision cannot be negative", "base_revision")

    if existing is None:
        if base_revision == 0:
            return Decision("create")
        # The client believes the note exists and the server has never seen it: it was deleted on
        # another device and purged, or it belongs to another workspace. Either way, not a create.
        return Decision("conflict", "The note does not exist on the server")

    if base_revision == 0:
        return Decision("conflict", "A note with this id already exists on the server")
    if base_revision != existing.revision:
        return Decision("conflict", "This note changed since the delta was based on it")
    if op == "upsert" and existing.deleted:
        # Editing a note another device deleted: the person gets their text back as a new note
        # rather than a silent resurrection of something they deleted.
        return Decision("conflict", "This note was deleted elsewhere")
    return Decision("apply")


def _payload(note: Note, op: str) -> SyncChange:
    return SyncChange(
        client_note_id=note.external_id or str(note.id),
        note_id=str(note.id),
        op=op,
        revision=note.revision,
        deleted=note.deleted_at is not None,
        title=note.title,
        body=note.body,
        folder=note.folder,
        properties=note.properties or {},
        pinned=note.pinned,
        tags=list(note.tags or []),
        updated_at=note.updated_at.isoformat() if note.updated_at else None,
    )


def _conflict_payload(note: Note) -> dict:
    return _payload(note, "upsert").model_dump(mode="json")


def _find(session: Session, workspace: Workspace, client_note_id: str) -> Note | None:
    return session.scalar(
        select(Note).where(Note.workspace_id == workspace.id, Note.external_id == client_note_id)
    )


def _replay(session: Session, note: Note, client_id: str, base_revision: int) -> NoteChange | None:
    return session.scalar(
        select(NoteChange).where(
            NoteChange.workspace_id == note.workspace_id,
            NoteChange.note_id == note.id,
            NoteChange.client_id == client_id,
            NoteChange.base_revision == base_revision,
        )
    )


def _log(
    session: Session,
    note: Note,
    op: str,
    *,
    principal: Principal,
    client_id: str,
    base_revision: int,
) -> None:
    session.add(
        NoteChange(
            workspace_id=note.workspace_id,
            note_id=note.id,
            op=op,
            revision=note.revision,
            client_id=client_id,
            base_revision=base_revision,
            actor_id=principal.user.id,
        )
    )


def _claim(session: Session, note: Note, expected: int, values: dict) -> bool:
    """Move the note forward only if it is still where the client left it. One statement decides."""
    claimed = session.execute(
        update(Note)
        .where(Note.id == note.id, Note.revision == expected)
        .values(revision=Note.revision + 1, updated_at=datetime.now(UTC), **values)
    )
    return claimed.rowcount == 1


def apply_delta(
    session: Session,
    workspace: Workspace,
    principal: Principal,
    delta: SyncDelta,
    client_id: str,
) -> SyncResult:
    existing = _find(session, workspace, delta.client_note_id)

    if existing is not None:
        replayed = _replay(session, existing, client_id, delta.base_revision)
        if replayed is not None:
            # The answer to this delta was lost on the way back. Apply nothing, answer the same.
            return SyncResult(
                client_note_id=delta.client_note_id,
                status="applied",
                revision=existing.revision,
            )

    state = None if existing is None else NoteState(revision=existing.revision, deleted=existing.deleted_at is not None)
    decision = decide(state, delta.op, delta.base_revision)

    if decision.kind == "rejected":
        return SyncResult(
            client_note_id=delta.client_note_id,
            status="rejected",
            field=decision.field,
            reason=decision.reason,
        )

    if decision.kind == "conflict":
        return SyncResult(
            client_note_id=delta.client_note_id,
            status="conflict",
            revision=existing.revision if existing is not None else None,
            current=_conflict_payload(existing) if existing is not None else None,
            reason=decision.reason,
        )

    if decision.kind == "create":
        if delta.op != "upsert":
            return SyncResult(
                client_note_id=delta.client_note_id,
                status="rejected",
                field="op",
                reason="Only an upsert can create a note",
            )
        if not (delta.title or "").strip():
            return SyncResult(
                client_note_id=delta.client_note_id,
                status="rejected",
                field="title",
                reason="A new note needs a title",
            )
        note = Note(
            workspace_id=workspace.id,
            title=delta.title,
            body=delta.body or "",
            folder=delta.folder or "",
            properties=delta.properties or {},
            pinned=bool(delta.pinned),
            tags=clean_explicit_tags(delta.tags or []),
            external_id=delta.client_note_id,
        )
        session.add(note)
        session.flush()
        sync_tags(session, note)
        sync_links(session, note)
        resolve_title(session, note.workspace_id, note.title, note.id)
        _log(session, note, "upsert", principal=principal, client_id=client_id, base_revision=0)
        record(
            session,
            "note.create",
            principal=principal,
            workspace_id=note.workspace_id,
            target_type="note",
            target_id=note.id,
            detail={"via": "sync", "client_id": client_id},
        )
        session.commit()
        return SyncResult(client_note_id=delta.client_note_id, status="applied", revision=note.revision)

    assert existing is not None  # "apply" always has a row behind it
    expected = existing.revision
    previous_title = existing.title

    if delta.op == "upsert":
        values: dict = {}
        if delta.title is not None and delta.title != existing.title:
            values["title"] = delta.title
        if delta.body is not None and delta.body != existing.body:
            values["body"] = delta.body
        if delta.folder is not None and delta.folder != existing.folder:
            values["folder"] = delta.folder
        if delta.properties is not None and delta.properties != (existing.properties or {}):
            values["properties"] = delta.properties
        if delta.pinned is not None and delta.pinned != existing.pinned:
            values["pinned"] = delta.pinned
        if delta.tags is not None:
            cleaned = clean_explicit_tags(delta.tags)
            if cleaned != list(existing.tags or []):
                values["tags"] = cleaned
        values["deleted_at"] = None
    elif delta.op == "delete":
        values = {"deleted_at": datetime.now(UTC)}
    else:  # restore
        values = {"deleted_at": None}

    if not _claim(session, existing, expected, values):
        session.rollback()
        current = _find(session, workspace, delta.client_note_id)
        return SyncResult(
            client_note_id=delta.client_note_id,
            status="conflict",
            revision=current.revision if current is not None else None,
            current=_conflict_payload(current) if current is not None else None,
            reason="This note changed since the delta was based on it",
        )

    session.refresh(existing)
    if delta.op == "upsert":
        if "body" in values or "tags" in values:
            sync_tags(session, existing)
        if "body" in values:
            sync_links(session, existing)
        if existing.title != previous_title:
            retitle_links(session, existing, previous_title)
            resolve_title(session, existing.workspace_id, existing.title, existing.id)
    _log(session, existing, delta.op, principal=principal, client_id=client_id, base_revision=expected)
    record(
        session,
        "note.sync",
        principal=principal,
        workspace_id=existing.workspace_id,
        target_type="note",
        target_id=existing.id,
        detail={"op": delta.op, "client_id": client_id},
    )
    session.commit()
    return SyncResult(client_note_id=delta.client_note_id, status="applied", revision=existing.revision)


def changes_since(session: Session, workspace: Workspace, since: int, limit: int) -> tuple[list[SyncChange], int, bool]:
    """The workspace's changes above `since`, oldest first, plus the cursor they reach."""
    rows = session.execute(
        select(NoteChange, Note)
        .join(Note, Note.id == NoteChange.note_id)
        .where(NoteChange.workspace_id == workspace.id, NoteChange.id > since)
        .order_by(NoteChange.id)
        .limit(limit + 1)
    ).all()
    has_more = len(rows) > limit
    page = rows[:limit]
    changes = [_payload(note, change.op) for change, note in page]
    cursor = page[-1][0].id if page else since
    return changes, cursor, has_more
