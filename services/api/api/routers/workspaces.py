"""Workspaces. Every route goes through require_workspace() for the ownership check."""
from __future__ import annotations

import uuid
from datetime import UTC, datetime

from fastapi import APIRouter, Depends, Response, status
from sqlalchemy import func, select
from sqlalchemy.orm import Session

from api.core.audit import record
from api.core.deps import Principal, WorkspaceAccess, get_principal, require_workspace
from api.core.errors import Conflict, Forbidden, NotFound
from api.db.base import get_session
from api.db.models import Attachment, Membership, Note, Tag, User, Workspace
from api.schemas.auth import (
    MemberAdd,
    MemberOut,
    MemberPatch,
    WorkspaceCreate,
    WorkspaceDetail,
    WorkspaceOut,
    WorkspacePatch,
)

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
    record(
        session, "workspace.create", principal=principal, workspace_id=workspace.id, target_type="workspace", target_id=workspace.id
    )
    session.commit()
    return WorkspaceOut(
        id=workspace.id,
        name=workspace.name,
        role="owner",
        settings=workspace.settings or {},
        created_at=workspace.created_at,
    )


def _member_out(user: User, role: str, created_at: datetime) -> MemberOut:
    return MemberOut(user_id=user.id, email=user.email, display_name=user.display_name, role=role, created_at=created_at)


def _owner_count(session: Session, workspace_id: uuid.UUID) -> int:
    return int(
        session.scalar(
            select(func.count())
            .select_from(Membership)
            .where(Membership.workspace_id == workspace_id, Membership.role == "owner")
        )
        or 0
    )


@router.get("/{workspace_id}/members", response_model=list[MemberOut])
def list_members(
    access: WorkspaceAccess = Depends(require_workspace("viewer")),
    session: Session = Depends(get_session),
) -> list[MemberOut]:
    rows = session.execute(
        select(User, Membership.role, Membership.created_at)
        .join(Membership, Membership.user_id == User.id)
        .where(Membership.workspace_id == access.workspace.id)
        .order_by(Membership.created_at, User.email)
    ).all()
    return [_member_out(user, role, created_at) for user, role, created_at in rows]


@router.post("/{workspace_id}/members", response_model=MemberOut, status_code=status.HTTP_201_CREATED)
def add_member(
    body: MemberAdd,
    access: WorkspaceAccess = Depends(require_workspace("owner")),
    session: Session = Depends(get_session),
) -> MemberOut:
    """Membership is by existing account: there is no invitation mail path yet, so the email must belong to a user."""
    workspace = access.workspace
    user = session.scalar(select(User).where(User.email == body.email))
    if user is None:
        raise NotFound("No account with that email address")
    existing = session.get(Membership, (workspace.id, user.id))
    if existing is not None:
        raise Conflict("That person is already a member of this workspace")
    membership = Membership(workspace_id=workspace.id, user_id=user.id, role=body.role)
    session.add(membership)
    record(
        session,
        "member.add",
        principal=access.principal,
        workspace_id=workspace.id,
        target_type="user",
        target_id=user.id,
        detail={"role": body.role},
    )
    session.commit()
    session.refresh(membership)
    return _member_out(user, membership.role, membership.created_at)


@router.patch("/{workspace_id}/members/{user_id}", response_model=MemberOut)
def change_member_role(
    user_id: uuid.UUID,
    body: MemberPatch,
    access: WorkspaceAccess = Depends(require_workspace("owner")),
    session: Session = Depends(get_session),
) -> MemberOut:
    workspace = access.workspace
    membership = session.get(Membership, (workspace.id, user_id))
    if membership is None:
        raise NotFound("That person is not a member of this workspace")
    if membership.role == "owner" and body.role != "owner" and _owner_count(session, workspace.id) <= 1:
        raise Conflict("A workspace must keep at least one owner", code="last_owner")
    previous = membership.role
    membership.role = body.role
    user = session.get(User, user_id)
    record(
        session,
        "member.role_change",
        principal=access.principal,
        workspace_id=workspace.id,
        target_type="user",
        target_id=user_id,
        detail={"from": previous, "to": body.role},
    )
    session.commit()
    return _member_out(user, membership.role, membership.created_at)


@router.delete("/{workspace_id}/members/{user_id}", status_code=status.HTTP_204_NO_CONTENT)
def remove_member(
    user_id: uuid.UUID,
    access: WorkspaceAccess = Depends(require_workspace("owner")),
    session: Session = Depends(get_session),
) -> Response:
    workspace = access.workspace
    membership = session.get(Membership, (workspace.id, user_id))
    if membership is None:
        raise NotFound("That person is not a member of this workspace")
    if membership.role == "owner" and _owner_count(session, workspace.id) <= 1:
        raise Conflict("A workspace must keep at least one owner", code="last_owner")
    record(
        session,
        "member.remove",
        principal=access.principal,
        workspace_id=workspace.id,
        target_type="user",
        target_id=user_id,
        detail={"role": membership.role},
    )
    session.delete(membership)
    session.commit()
    return Response(status_code=status.HTTP_204_NO_CONTENT)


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
    fields = [name for name in ("name", "settings") if getattr(body, name) is not None]
    record(
        session,
        "workspace.update",
        principal=access.principal,
        workspace_id=workspace.id,
        target_type="workspace",
        target_id=workspace.id,
        detail={"fields": fields},
    )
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
    # Authority is the role, held on the principal, and nothing else. An owner_id check here
    # was a second axis outside the scope model, and it left a workspace undeletable by anyone
    # once the creator stopped being a member.
    access.workspace.deleted_at = datetime.now(UTC)
    record(
        session,
        "workspace.delete",
        principal=access.principal,
        workspace_id=access.workspace.id,
        target_type="workspace",
        target_id=access.workspace.id,
    )
    session.commit()
    return Response(status_code=status.HTTP_204_NO_CONTENT)
