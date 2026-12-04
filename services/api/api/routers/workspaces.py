"""Workspaces. Every route goes through require_workspace() for the ownership check."""
from __future__ import annotations

import uuid
from datetime import datetime, timezone

from fastapi import APIRouter, Depends, Response, status
from sqlalchemy import func, select
from sqlalchemy.orm import Session

from api.core.deps import Principal, WorkspaceAccess, get_principal, require_workspace
from api.core.errors import Forbidden, NotFound
from api.db.base import get_session
from api.db.models import Attachment, Membership, Note, Tag, User, Workspace
from api.schemas.auth import WorkspaceCreate, WorkspaceDetail, WorkspaceOut, WorkspacePatch

router = APIRouter(prefix="/workspaces", tags=["workspaces"])


@router.get("", response_model=list[WorkspaceOut])
def list_workspaces(
    principal: Principal = Depends(get_principal),
    session: Session = Depends(get_session),
) -> list[WorkspaceOut]:
    rows = session.execute(
        select(Workspace, Membership.role)
        .join(Membership, Membership.workspace_id == Workspace.id)
        .where(Membership.user_id == principal.user.id, Workspace.deleted_at.is_(None))
        .order_by(Workspace.created_at)
    ).all()
    return [
        WorkspaceOut(
            id=workspace.id,
            name=workspace.name,
            role=role,
            settings=workspace.settings or {},
            created_at=workspace.created_at,
        )
        for workspace, role in rows
    ]


@router.post("", response_model=WorkspaceOut, status_code=status.HTTP_201_CREATED)
def create_workspace(
    body: WorkspaceCreate,
    principal: Principal = Depends(get_principal),
    session: Session = Depends(get_session),
) -> WorkspaceOut:
    if principal.kind == "token" and "write" not in principal.scopes:
        raise Forbidden("This token does not have the write scope")
    workspace = Workspace(name=body.name, owner_id=principal.user.id)
    session.add(workspace)
    session.flush()
    session.add(Membership(workspace_id=workspace.id, user_id=principal.user.id, role="owner"))
    session.commit()
    return WorkspaceOut(
        id=workspace.id,
        name=workspace.name,
        role="owner",
        settings=workspace.settings or {},
        created_at=workspace.created_at,
    )


@router.get("/{workspace_id}", response_model=WorkspaceDetail)
def get_workspace(
    access: WorkspaceAccess = Depends(require_workspace("viewer")),
    session: Session = Depends(get_session),
) -> WorkspaceDetail:
    workspace = access.workspace
    notes = session.scalar(
        select(func.count()).select_from(Note).where(Note.workspace_id == workspace.id, Note.deleted_at.is_(None))
    )
    tags = session.scalar(select(func.count()).select_from(Tag).where(Tag.workspace_id == workspace.id))
    attachments = session.scalar(
        select(func.count())
        .select_from(Attachment)
        .where(Attachment.workspace_id == workspace.id, Attachment.deleted_at.is_(None))
    )
    members = session.scalar(select(func.count()).select_from(Membership).where(Membership.workspace_id == workspace.id))
    return WorkspaceDetail(
        id=workspace.id,
        name=workspace.name,
        role=access.role,
        settings=workspace.settings or {},
        created_at=workspace.created_at,
        counts={
            "notes": int(notes or 0),
            "tags": int(tags or 0),
            "attachments": int(attachments or 0),
            "members": int(members or 0),
        },
    )


@router.patch("/{workspace_id}", response_model=WorkspaceOut)
def patch_workspace(
    body: WorkspacePatch,
    access: WorkspaceAccess = Depends(require_workspace("editor")),
    session: Session = Depends(get_session),
) -> WorkspaceOut:
    workspace = access.workspace
    if body.name is not None:
        workspace.name = body.name
    if body.settings is not None:
        merged = dict(workspace.settings or {})
        merged.update(body.settings)
        workspace.settings = merged
    session.commit()
    return WorkspaceOut(
        id=workspace.id,
        name=workspace.name,
        role=access.role,
        settings=workspace.settings or {},
        created_at=workspace.created_at,
    )


@router.delete("/{workspace_id}", status_code=status.HTTP_204_NO_CONTENT)
def delete_workspace(
    access: WorkspaceAccess = Depends(require_workspace("owner")),
    session: Session = Depends(get_session),
) -> Response:
    if access.workspace.owner_id != access.principal.user.id:
        raise Forbidden("Only the owner can delete a workspace")
    access.workspace.deleted_at = datetime.now(timezone.utc)
    session.commit()
    return Response(status_code=status.HTTP_204_NO_CONTENT)
