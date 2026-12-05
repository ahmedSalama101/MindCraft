"""Audit log reads. Workspace history is owner-only; your own account events are yours to read."""
from __future__ import annotations

import uuid
from datetime import datetime

from fastapi import APIRouter, Depends, Query
from sqlalchemy import select
from sqlalchemy.orm import Session

from api.core.deps import ROLE_RANK, ROLE_SCOPE, Principal, get_principal, has_scope, has_scope
from api.core.errors import Forbidden, Invalid, NotFound
from api.db.base import get_session
from api.db.models import AuditLog, Membership, User, Workspace
from api.schemas.audit import AuditEntry, AuditPage

router = APIRouter(tags=["audit"])

MAX_LIMIT = 200


def _entry(row: AuditLog, email: str | None) -> AuditEntry:
    return AuditEntry(
        id=row.id,
        action=row.action,
        workspace_id=row.workspace_id,
        actor_id=row.actor_id,
        actor_email=email,
        target_type=row.target_type,
        target_id=row.target_id,
        detail=row.detail or {},
        created_at=row.created_at,
    )


def _cursor(value: str) -> tuple[datetime, uuid.UUID]:
    try:
        stamp, raw_id = value.split("|", 1)
        return datetime.fromisoformat(stamp), uuid.UUID(raw_id)
    except ValueError as exc:
        raise Invalid("That cursor is not valid") from exc


def _page(session: Session, base, limit: int, cursor: str | None) -> AuditPage:
    query = base.order_by(AuditLog.created_at.desc(), AuditLog.id.desc()).limit(limit + 1)
    if cursor:
        created_at, row_id = _cursor(cursor)
        query = query.where((AuditLog.created_at, AuditLog.id) < (created_at, row_id))
    rows = session.execute(query).scalars().all()
    has_more = len(rows) > limit
    rows = rows[:limit]
    emails = {
        user.id: user.email
        for user in session.scalars(select(User).where(User.id.in_({row.actor_id for row in rows if row.actor_id}))).all()
    }
    next_cursor = f"{rows[-1].created_at.isoformat()}|{rows[-1].id}" if has_more and rows else None
    return AuditPage(entries=[_entry(row, emails.get(row.actor_id)) for row in rows], next_cursor=next_cursor)


def _owner_of(session: Session, principal: Principal, workspace_id: uuid.UUID) -> Workspace:
    """Owner check that survives deletion: a deleted workspace's log is exactly what an owner may need later."""
    workspace = session.get(Workspace, workspace_id)
    if workspace is None:
        raise NotFound("Workspace not found")
    membership = session.get(Membership, (workspace.id, principal.user.id))
    if membership is None:
        raise Forbidden("You do not have access to this workspace")
    if ROLE_RANK.get(membership.role, 0) < ROLE_RANK["owner"]:
        raise Forbidden("This action needs the owner role")
    if not has_scope(principal, ROLE_SCOPE["owner"]):
        raise Forbidden("The admin scope is required")
    return workspace


@router.get("/workspaces/{workspace_id}/audit", response_model=AuditPage)
def workspace_audit(
    workspace_id: uuid.UUID,
    principal: Principal = Depends(get_principal),
    session: Session = Depends(get_session),
    action: str | None = Query(default=None, max_length=80),
    actor_id: uuid.UUID | None = Query(default=None),
    target_type: str | None = Query(default=None, max_length=40),
    target_id: uuid.UUID | None = Query(default=None),
    since: datetime | None = Query(default=None),
    until: datetime | None = Query(default=None),
    limit: int = Query(default=50, ge=1, le=MAX_LIMIT),
    cursor: str | None = Query(default=None),
) -> AuditPage:
    workspace = _owner_of(session, principal, workspace_id)
    query = select(AuditLog).where(AuditLog.workspace_id == workspace.id)
    if action:
        query = query.where(AuditLog.action == action)
    if actor_id:
        query = query.where(AuditLog.actor_id == actor_id)
    if target_type:
        query = query.where(AuditLog.target_type == target_type)
    if target_id:
        query = query.where(AuditLog.target_id == target_id)
    if since:
        query = query.where(AuditLog.created_at >= since)
    if until:
        query = query.where(AuditLog.created_at <= until)
    return _page(session, query, limit, cursor)


@router.get("/audit/me", response_model=AuditPage)
def my_audit(
    principal: Principal = Depends(get_principal),
    session: Session = Depends(get_session),
    action: str | None = Query(default=None, max_length=80),
    since: datetime | None = Query(default=None),
    until: datetime | None = Query(default=None),
    limit: int = Query(default=50, ge=1, le=MAX_LIMIT),
    cursor: str | None = Query(default=None),
) -> AuditPage:
    """Everything you did, workspace or not, including work in a workspace you have since lost or deleted."""
    if not has_scope(principal, "read"):
        raise Forbidden("The read scope is required")
    query = select(AuditLog).where(AuditLog.actor_id == principal.user.id)
    if action:
        query = query.where(AuditLog.action == action)
    if since:
        query = query.where(AuditLog.created_at >= since)
    if until:
        query = query.where(AuditLog.created_at <= until)
    return _page(session, query, limit, cursor)
