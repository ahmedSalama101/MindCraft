"""Attachment metadata in and out."""
from __future__ import annotations

import uuid
from datetime import datetime

from pydantic import BaseModel


class AttachmentMeta(BaseModel):
    id: uuid.UUID
    note_id: uuid.UUID | None
    filename: str
    mime_type: str
    byte_size: int
    sha256: str
    created_at: datetime
    url: str
