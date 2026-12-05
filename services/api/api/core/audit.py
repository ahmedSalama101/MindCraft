"""Audit trail. One row per mutation that matters, written in the same transaction as the change.

What is recorded and why is listed in services/api/docs/AUDIT.md. Nothing here stores note bodies, file bytes,
passwords or token values: detail carries identifiers and field names only.
"""
from __future__ import annotations

import uuid

from sqlalchemy.orm import Session

from api.core.deps import Principal
from api.db.models import AuditLog


def record(
    session: Session,
    action: str,
    *,
    principal: Principal | None = None,
    workspace_id: uuid.UUID | None = None,
    target_type: str | None = None,
    target_id: uuid.UUID | None = None,
    detail: dict | None = None,
    actor_id: uuid.UUID | None = None,
) -> AuditLog:
    """Stage an audit row. The caller commits it together with the change it describes."""
    resolved_actor = principal.user.id if principal is not None else actor_id
    row = AuditLog(
        workspace_id=workspace_id,
        actor_id=resolved_actor,
        action=action,
        target_type=target_type,
        target_id=target_id,
        detail=detail or {},
    )
    session.add(row)
    return row
