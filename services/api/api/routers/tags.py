"""Tags: list with counts, create or rename, delete. Deleting a tag removes its links, not its notes."""
from __future__ import annotations

import uuid
from datetime import UTC, datetime

from fastapi import APIRouter, Depends, Response, status
from pydantic import BaseModel, Field
from sqlalchemy import delete, func, select
from sqlalchemy.orm import Session

from api.core.audit import record
from api.core.deps import ROLE_RANK, ROLE_SCOPE, Principal, WorkspaceAccess, get_principal, require_workspace
from api.core.errors import Conflict, Forbidden, NotFound
from api.db.base import get_session
from api.db.models import Membership, Note, NoteTag, Tag, TagCorrection, Workspace
from api.services.markup import clean_explicit_tags

router = APIRouter(tags=["tags"])


class TagCreate(BaseModel):
    name: str = Field(min_length=1, max_length=64)
    new_name: str | None = Field(default=None, min_length=1, max_length=64)


class TagOut(BaseModel):
    id: uuid.UUID
    name: str
    count: int


def _counts(session: Session, workspace_id: uuid.UUID) -> list[TagOut]:
    rows = session.execute(
        select(Tag.id, Tag.name, func.count(NoteTag.note_id))
        .outerjoin(NoteTag, NoteTag.tag_id == Tag.id)
        .where(Tag.workspace_id == workspace_id)
        .group_by(Tag.id, Tag.name)
        .order_by(Tag.name)
    ).all()
    return [TagOut(id=row[0], name=row[1], count=int(row[2])) for row in rows]


def _tag_count(session: Session, tag_id: uuid.UUID) -> int:
    return int(session.scalar(select(func.count()).select_from(NoteTag).where(NoteTag.tag_id == tag_id)) or 0)


def _record_correction(session: Session, workspace_id: uuid.UUID, old: str, new: str | None) -> None:
    """Remember the rename or delete so derivation cannot bring the old name back on the next edit."""
    row = session.get(TagCorrection, (workspace_id, old))
    if row is None:
        session.add(TagCorrection(workspace_id=workspace_id, old_name=old, new_name=new))
    else:
        row.new_name = new
    # A chain: anything that used to become old now becomes what old became.
    for chained in session.scalars(
        select(TagCorrection).where(TagCorrection.workspace_id == workspace_id, TagCorrection.new_name == old)
    ).all():
        chained.new_name = new


def _rewrite_note_tags(session: Session, workspace_id: uuid.UUID, old: str, new: str | None) -> None:
    """notes.tags is the authority for explicit tags; note_tags only mirrors it.

    A rename or delete has to change the array too, or the next edit of the note rebuilds the old
    tag from it. Each note it touches is a content change, so it gets a new revision and updated_at.
    """
    now = datetime.now(UTC)
    rows = session.scalars(select(Note).where(Note.workspace_id == workspace_id, Note.tags.any(old))).all()
    for note in rows:
        renamed = [new if name == old else name for name in note.tags if not (name == old and new is None)]
        note.tags = list(dict.fromkeys(renamed))
        note.revision = note.revision + 1
        note.updated_at = now


@router.get("/workspaces/{workspace_id}/tags", response_model=list[TagOut])
def list_tags(
    access: WorkspaceAccess = Depends(require_workspace("viewer")),
    session: Session = Depends(get_session),
) -> list[TagOut]:
    return _counts(session, access.workspace.id)


@router.post("/workspaces/{workspace_id}/tags", response_model=TagOut, status_code=status.HTTP_201_CREATED)
def create_or_rename_tag(
    body: TagCreate,
    access: WorkspaceAccess = Depends(require_workspace("editor")),
    session: Session = Depends(get_session),
) -> TagOut:
    name = clean_explicit_tags([body.name])[0]
    tag = session.scalar(select(Tag).where(Tag.workspace_id == access.workspace.id, Tag.name == name))
    if tag is None:
        tag = Tag(workspace_id=access.workspace.id, name=name)
        session.add(tag)
        session.flush()
    elif body.new_name:
        new_name = clean_explicit_tags([body.new_name])[0]
        clash = session.scalar(
            select(Tag.id).where(Tag.workspace_id == access.workspace.id, Tag.name == new_name, Tag.id != tag.id)
        )
        if clash is not None:
            raise Conflict("A tag with that name already exists")
        old_name = tag.name
        if old_name == new_name:
            # A no-op rename must not touch a single note: revisions would bump and editors would 409.
            return TagOut(id=tag.id, name=tag.name, count=_tag_count(session, tag.id))
        _record_correction(session, access.workspace.id, old_name, new_name)
        _rewrite_note_tags(session, access.workspace.id, tag.name, new_name)
        tag.name = new_name
        record(
            session,
            "tag.rename",
            principal=access.principal,
            workspace_id=access.workspace.id,
            target_type="tag",
            target_id=tag.id,
            detail={"from": old_name, "to": new_name},
        )
    else:
        record(
            session,
            "tag.create",
            principal=access.principal,
            workspace_id=access.workspace.id,
            target_type="tag",
            target_id=tag.id,
            detail={"name": tag.name},
        )
    session.commit()
    count = session.scalar(select(func.count()).select_from(NoteTag).where(NoteTag.tag_id == tag.id))
    return TagOut(id=tag.id, name=tag.name, count=int(count or 0))


@router.delete("/tags/{tag_id}", status_code=status.HTTP_204_NO_CONTENT)
def delete_tag(
    tag_id: uuid.UUID,
    principal: Principal = Depends(get_principal),
    session: Session = Depends(get_session),
) -> Response:
    tag = session.get(Tag, tag_id)
    if tag is None:
        raise NotFound("Tag not found")
    workspace = session.get(Workspace, tag.workspace_id)
    if workspace is None or workspace.deleted_at is not None:
        raise NotFound("Tag not found")
    membership = session.get(Membership, (workspace.id, principal.user.id))
    if membership is None:
        raise Forbidden("You do not have access to this tag")
    if ROLE_RANK.get(membership.role, 0) < ROLE_RANK["editor"]:
        raise Forbidden("This action needs the editor role")
    if principal.kind == "token" and ROLE_SCOPE["editor"] not in principal.scopes:
        raise Forbidden("This token does not have the write scope")
    record(
        session,
        "tag.delete",
        principal=principal,
        workspace_id=workspace.id,
        target_type="tag",
        target_id=tag.id,
        detail={"name": tag.name},
    )
    _record_correction(session, workspace.id, tag.name, None)
    _rewrite_note_tags(session, workspace.id, tag.name, None)
    session.execute(delete(NoteTag).where(NoteTag.tag_id == tag.id))
    session.delete(tag)
    session.commit()
    return Response(status_code=status.HTTP_204_NO_CONTENT)
