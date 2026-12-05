"""Collection bodies. A collection sits beside notes.folder, never in place of it."""
from __future__ import annotations

import uuid
from datetime import datetime

from pydantic import BaseModel, Field


class CollectionCreate(BaseModel):
    name: str = Field(min_length=1, max_length=120)
    parent_id: uuid.UUID | None = None


class CollectionPatch(BaseModel):
    name: str | None = Field(default=None, min_length=1, max_length=120)
    parent_id: uuid.UUID | None = None
    move_to_root: bool = False


class CollectionOut(BaseModel):
    id: uuid.UUID
    name: str
    parent_id: uuid.UUID | None
    note_count: int
    created_at: datetime


class CollectionNote(BaseModel):
    note_id: uuid.UUID
