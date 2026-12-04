"""Note request and response bodies. Revisions are the concurrency contract."""
from __future__ import annotations

import uuid
from datetime import datetime

from pydantic import BaseModel, Field

MAX_BODY = 500_000


class NoteCreate(BaseModel):
    title: str = Field(min_length=1, max_length=500)
    body: str = Field(default="", max_length=MAX_BODY)
    folder: str = Field(default="", max_length=500)
    properties: dict = Field(default_factory=dict)
    pinned: bool = False
    tags: list[str] = Field(default_factory=list)


class NotePatch(BaseModel):
    title: str | None = Field(default=None, min_length=1, max_length=500)
    body: str | None = Field(default=None, max_length=MAX_BODY)
    folder: str | None = Field(default=None, max_length=500)
    properties: dict | None = None
    pinned: bool | None = None
    tags: list[str] | None = None


class NoteOut(BaseModel):
    id: uuid.UUID
    workspace_id: uuid.UUID
    title: str
    body: str
    folder: str
    properties: dict
    pinned: bool
    revision: int
    created_at: datetime
    updated_at: datetime


class NoteSummary(BaseModel):
    id: uuid.UUID
    title: str
    folder: str
    pinned: bool
    revision: int
    created_at: datetime
    updated_at: datetime
    tags: list[str] = Field(default_factory=list)


class NoteListOut(BaseModel):
    items: list[NoteSummary]
    next_cursor: str | None = None


class LinkOut(BaseModel):
    target_title: str
    target_note_id: uuid.UUID | None
    source_note_id: uuid.UUID


class AttachmentOut(BaseModel):
    id: uuid.UUID
    filename: str
    mime_type: str
    byte_size: int
    sha256: str


class NoteDetail(NoteOut):
    tags: list[str] = Field(default_factory=list)
    links: list[LinkOut] = Field(default_factory=list)
    backlinks: list[LinkOut] = Field(default_factory=list)
    attachments: list[AttachmentOut] = Field(default_factory=list)
