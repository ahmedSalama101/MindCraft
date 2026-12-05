"""Collections: named, nestable groups of notes. notes.folder stays exactly as it is."""
from __future__ import annotations

import uuid
from datetime import UTC, datetime

from fastapi import APIRouter, Depends, Response, status
from sqlalchemy import delete, func, select
from sqlalchemy.orm import Session

from api.core.audit import record
from api.core.deps import ROLE_RANK, ROLE_SCOPE, Principal, WorkspaceAccess, get_principal, require_workspace
from api.core.errors import Conflict, Forbidden, Invalid, NotFound
from api.db.base import get_session
from api.db.models import Collection, Membership, Note, NoteCollection, Workspace
from api.schemas.collections import CollectionCreate, CollectionNote, CollectionOut, CollectionPatch

router = APIRouter(tags=["collections"])

MAX_DEPTH = 20


def _out(session: Session, collection: Collection) -> CollectionOut:
    count = session.scalar(
        select(func.count()).select_from(NoteCollection).where(NoteCollection.collection_id == collection.id)
    )
    return CollectionOut(
        id=collection.id,
        name=collection.name,
        parent_id=collection.parent_id,
        note_count=int(count or 0),
        created_at=collection.created_at,
    )


def _collection_for(session: Session, principal: Principal, collection_id: uuid.UUID, min_role: str) -> Collection:
    collection = session.get(Collection, collection_id)
    if collection is None:
        raise NotFound("Collection not found")
    workspace = session.get(Workspace, collection.workspace_id)
    if workspace is None or workspace.deleted_at is not None:
        raise NotFound("Collection not found")
    membership = session.get(Membership, (workspace.id, principal.user.id))
    if membership is None:
        raise Forbidden("You do not have access to this collection")
    if ROLE_RANK.get(membership.role, 0) < ROLE_RANK[min_role]:
        raise Forbidden(f"This action needs the {min_role} role")
    if principal.kind == "token" and ROLE_SCOPE[min_role] not in principal.scopes:
        raise Forbidden(f"This token does not have the {ROLE_SCOPE[min_role]} scope")
    return collection


def _check_parent(
    session: Session, workspace_id: uuid.UUID, parent_id: uuid.UUID | None, *, moving: uuid.UUID | None = None
) -> None:
    """A parent must live in the same workspace and must not be the collection itself or its descendant."""
    if parent_id is None:
        return
    parent = session.get(Collection, parent_id)
    if parent is None or parent.workspace_id != workspace_id:
        raise Invalid("The parent collection must be in the same workspace")
    if moving is not None and parent.id == moving:
        raise Invalid("A collection cannot be its own parent")
    depth = 0
    cursor = parent
    while cursor is not None:
        if moving is not None and cursor.id == moving:
            raise Invalid("A collection cannot move under one of its own children")
        depth += 1
        if depth > MAX_DEPTH:
            raise Invalid("Collections are nested too deeply")
        cursor = session.get(Collection, cursor.parent_id) if cursor.parent_id else None


@router.get("/workspaces/{workspace_id}/collections", response_model=list[CollectionOut])
def list_collections(
    access: WorkspaceAccess = Depends(require_workspace("viewer")),
    session: Session = Depends(get_session),
) -> list[CollectionOut]:
    rows = session.scalars(
        select(Collection).where(Collection.workspace_id == access.workspace.id).order_by(Collection.name)
    ).all()
    return [_out(session, row) for row in rows]


@router.post(
    "/workspaces/{workspace_id}/collections", response_model=CollectionOut, status_code=status.HTTP_201_CREATED
)
def create_collection(
    body: CollectionCreate,
    access: WorkspaceAccess = Depends(require_workspace("editor")),
    session: Session = Depends(get_session),
) -> CollectionOut:
    name = body.name.strip()
    if not name:
        raise Invalid("A collection needs a name")
    _check_parent(session, access.workspace.id, body.parent_id)
    clash = session.scalar(
        select(Collection.id).where(
            Collection.workspace_id == access.workspace.id,
            Collection.parent_id.is_(None) if body.parent_id is None else Collection.parent_id == body.parent_id,
            func.lower(Collection.name) == name.lower(),
        )
    )
    if clash is not None:
        raise Conflict("A collection with that name already exists here")
    collection = Collection(workspace_id=access.workspace.id, parent_id=body.parent_id, name=name)
    session.add(collection)
    session.flush()
    record(
        session,
        "collection.create",
        principal=access.principal,
        workspace_id=access.workspace.id,
        target_type="collection",
        target_id=collection.id,
        detail={"name": name, "parent_id": str(body.parent_id) if body.parent_id else None},
    )
    session.commit()
    return _out(session, collection)


@router.patch("/collections/{collection_id}", response_model=CollectionOut)
def patch_collection(
    collection_id: uuid.UUID,
    body: CollectionPatch,
    principal: Principal = Depends(get_principal),
    session: Session = Depends(get_session),
) -> CollectionOut:
    collection = _collection_for(session, principal, collection_id, "editor")
    fields: list[str] = []
    if body.name is not None:
        name = body.name.strip()
        if not name:
            raise Invalid("A collection needs a name")
        if name != collection.name:
            clash = session.scalar(
                select(Collection.id).where(
                    Collection.workspace_id == collection.workspace_id,
                    Collection.parent_id.is_(None)
                    if collection.parent_id is None
                    else Collection.parent_id == collection.parent_id,
                    func.lower(Collection.name) == name.lower(),
                    Collection.id != collection.id,
                )
            )
            if clash is not None:
                raise Conflict("A collection with that name already exists here")
            collection.name = name
            fields.append("name")
    if body.move_to_root:
        collection.parent_id = None
        fields.append("parent_id")
    elif body.parent_id is not None:
        _check_parent(session, collection.workspace_id, body.parent_id, moving=collection.id)
        collection.parent_id = body.parent_id
        fields.append("parent_id")
    if fields:
        collection.updated_at = datetime.now(UTC)
        record(
            session,
            "collection.update",
            principal=principal,
            workspace_id=collection.workspace_id,
            target_type="collection",
            target_id=collection.id,
            detail={"fields": fields},
        )
        session.commit()
    return _out(session, collection)


@router.delete("/collections/{collection_id}", status_code=status.HTTP_204_NO_CONTENT)
def delete_collection(
    collection_id: uuid.UUID,
    principal: Principal = Depends(get_principal),
    session: Session = Depends(get_session),
) -> Response:
    """Notes are never deleted with a collection; only the grouping and its child collections go."""
    collection = _collection_for(session, principal, collection_id, "editor")
    record(
        session,
        "collection.delete",
        principal=principal,
        workspace_id=collection.workspace_id,
        target_type="collection",
        target_id=collection.id,
        detail={"name": collection.name},
    )
    session.execute(delete(NoteCollection).where(NoteCollection.collection_id == collection.id))
    session.delete(collection)
    session.commit()
    return Response(status_code=status.HTTP_204_NO_CONTENT)


@router.post("/collections/{collection_id}/notes", response_model=CollectionOut, status_code=status.HTTP_201_CREATED)
def add_note(
    collection_id: uuid.UUID,
    body: CollectionNote,
    principal: Principal = Depends(get_principal),
    session: Session = Depends(get_session),
) -> CollectionOut:
    collection = _collection_for(session, principal, collection_id, "editor")
    note = session.get(Note, body.note_id)
    if note is None or note.workspace_id != collection.workspace_id or note.deleted_at is not None:
        raise NotFound("Note not found")
    if session.get(NoteCollection, (note.id, collection.id)) is not None:
        raise Conflict("That note is already in this collection")
    session.add(NoteCollection(note_id=note.id, collection_id=collection.id))
    record(
        session,
        "collection.note_add",
        principal=principal,
        workspace_id=collection.workspace_id,
        target_type="collection",
        target_id=collection.id,
        detail={"note_id": str(note.id)},
    )
    session.commit()
    return _out(session, collection)


@router.delete("/collections/{collection_id}/notes/{note_id}", status_code=status.HTTP_204_NO_CONTENT)
def remove_note(
    collection_id: uuid.UUID,
    note_id: uuid.UUID,
    principal: Principal = Depends(get_principal),
    session: Session = Depends(get_session),
) -> Response:
    collection = _collection_for(session, principal, collection_id, "editor")
    link = session.get(NoteCollection, (note_id, collection.id))
    if link is None:
        raise NotFound("That note is not in this collection")
    record(
        session,
        "collection.note_remove",
        principal=principal,
        workspace_id=collection.workspace_id,
        target_type="collection",
        target_id=collection.id,
        detail={"note_id": str(note_id)},
    )
    session.delete(link)
    session.commit()
    return Response(status_code=status.HTTP_204_NO_CONTENT)


@router.get("/collections/{collection_id}/notes", response_model=list[CollectionNote])
def collection_notes(
    collection_id: uuid.UUID,
    principal: Principal = Depends(get_principal),
    session: Session = Depends(get_session),
) -> list[CollectionNote]:
    collection = _collection_for(session, principal, collection_id, "viewer")
    rows = session.execute(
        select(NoteCollection.note_id)
        .join(Note, Note.id == NoteCollection.note_id)
        .where(NoteCollection.collection_id == collection.id, Note.deleted_at.is_(None))
        .order_by(NoteCollection.added_at)
    ).all()
    return [CollectionNote(note_id=row[0]) for row in rows]
