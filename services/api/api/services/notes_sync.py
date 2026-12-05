"""Keeping tags and wiki links in step with a note's text.

Called on create and on every change that touches the body or the title. Everything here works
inside the caller's transaction; nothing commits on its own.
"""
from __future__ import annotations

import uuid

from sqlalchemy import delete, func, select
from sqlalchemy.orm import Session

from api.db.models import Link, Note, NoteTag, Tag, TagCorrection
from api.services.markup import clean_explicit_tags, extract_links, extract_tags


def _tag_id(session: Session, workspace_id: uuid.UUID, name: str) -> uuid.UUID:
    existing = session.scalar(select(Tag.id).where(Tag.workspace_id == workspace_id, Tag.name == name))
    if existing is not None:
        return existing
    tag = Tag(workspace_id=workspace_id, name=name)
    session.add(tag)
    session.flush()
    return tag.id


def apply_tag_corrections(session: Session, workspace_id: uuid.UUID, names: list[str]) -> list[str]:
    """A rename or delete recorded in tag_corrections wins over what the body says, every time."""
    rows = session.scalars(select(TagCorrection).where(TagCorrection.workspace_id == workspace_id)).all()
    if not rows:
        return names
    rename = {row.old_name: row.new_name for row in rows}
    corrected: list[str] = []
    for original in names:
        current: str | None = original
        seen = 0
        while current in rename and seen < 10:
            current = rename[current]
            seen += 1
            if current is None:
                break
        if current is None:
            continue
        corrected.append(current)
    return list(dict.fromkeys(corrected))


def sync_tags(session: Session, note: Note) -> list[str]:
    """note_tags becomes derived-from-body plus explicitly assigned tags, then corrections apply."""
    explicit = clean_explicit_tags(note.tags)
    derived = list(dict.fromkeys(extract_tags(note.body) + explicit))
    desired = apply_tag_corrections(session, note.workspace_id, derived)
    # notes.tags stays the explicit list: writing derived tags back would make a body-only tag
    # impossible to remove by editing the body. Corrections apply to it, so a rename sticks.
    corrected_explicit = apply_tag_corrections(session, note.workspace_id, explicit)
    if corrected_explicit != list(note.tags or []):
        note.tags = corrected_explicit
    current = set(session.scalars(select(Tag.name).join(NoteTag, NoteTag.tag_id == Tag.id).where(NoteTag.note_id == note.id)))
    wanted = set(desired)

    for name in wanted - current:
        session.add(NoteTag(note_id=note.id, tag_id=_tag_id(session, note.workspace_id, name)))
    stale = current - wanted
    if stale:
        stale_ids = session.scalars(
            select(Tag.id).where(Tag.workspace_id == note.workspace_id, Tag.name.in_(stale))
        ).all()
        session.execute(delete(NoteTag).where(NoteTag.note_id == note.id, NoteTag.tag_id.in_(stale_ids)))
    session.flush()
    return desired


def resolve_title(session: Session, workspace_id: uuid.UUID, title: str, note_id: uuid.UUID | None = None) -> None:
    """Point every link that names this title at the note that now carries it."""
    target_id = note_id or session.scalar(
        select(Note.id).where(
            Note.workspace_id == workspace_id,
            func.lower(Note.title) == title.lower(),
            Note.deleted_at.is_(None),
        )
    )
    if target_id is None:
        return
    for link in session.scalars(
        select(Link).where(
            Link.workspace_id == workspace_id,
            func.lower(Link.target_title) == title.lower(),
            Link.target_note_id.is_distinct_from(target_id),
        )
    ).all():
        link.target_note_id = target_id


def sync_links(session: Session, note: Note) -> list[str]:
    """links for this note become exactly the [[titles]] in its body, resolved where possible."""
    targets = extract_links(note.body)
    existing = session.scalars(select(Link).where(Link.source_note_id == note.id)).all()
    by_title = {link.target_title: link for link in existing}
    wanted = set(targets)

    for link in existing:
        if link.target_title not in wanted:
            session.delete(link)

    for title in targets:
        link = by_title.get(title)
        if link is None:
            link = Link(workspace_id=note.workspace_id, source_note_id=note.id, target_title=title)
            session.add(link)
            session.flush()
        resolve_title(session, note.workspace_id, title)
    session.flush()
    return targets


def retitle_links(session: Session, note: Note, previous_title: str) -> None:
    """A renamed note keeps its incoming links, and they show the new title."""
    for link in session.scalars(select(Link).where(Link.target_note_id == note.id)).all():
        if link.target_title != note.title:
            link.target_title = note.title
    for link in session.scalars(
        select(Link).where(Link.workspace_id == note.workspace_id, Link.target_title == previous_title)
    ).all():
        link.target_note_id = note.id
    session.flush()
