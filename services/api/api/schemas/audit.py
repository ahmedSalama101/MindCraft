"""Audit log read bodies."""
from __future__ import annotations

import uuid
from datetime import datetime

from pydantic import BaseModel


class AuditEntry(BaseModel):
    id: uuid.UUID
    action: str
    workspace_id: uuid.UUID | None
    actor_id: uuid.UUID | None
    actor_email: str | None
    target_type: str | None
    target_id: uuid.UUID | None
    detail: dict
    created_at: datetime


class AuditPage(BaseModel):
    entries: list[AuditEntry]
    next_cursor: str | None = None
