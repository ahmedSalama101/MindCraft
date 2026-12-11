"""Request and response bodies for the batch sync endpoint (ADR-0030).

The envelope is deliberately narrow: one note per delta, the revision the client based it on, and
no way to say "apply this whatever the server has". A delta that does not match is answered with
the server's copy, never merged.
"""
from __future__ import annotations

from typing import Literal

from pydantic import BaseModel, Field

from api.schemas.notes import MAX_BODY

MAX_DELTAS = 200
MAX_CLIENT_NOTE_ID = 200
MAX_CLIENT_ID = 200

Op = Literal["upsert", "delete", "restore"]


class SyncDelta(BaseModel):
    client_note_id: str = Field(min_length=1, max_length=MAX_CLIENT_NOTE_ID)
    op: Op
    base_revision: int = Field(ge=0)
    title: str | None = Field(default=None, max_length=500)
    body: str | None = Field(default=None, max_length=MAX_BODY)
    folder: str | None = Field(default=None, max_length=500)
    properties: dict | None = None
    pinned: bool | None = None
    tags: list[str] | None = None
    client_updated_at: int | None = None


class SyncRequest(BaseModel):
    client_id: str = Field(min_length=1, max_length=MAX_CLIENT_ID)
    since: int = Field(default=0, ge=0)
    deltas: list[SyncDelta] = Field(default_factory=list, max_length=MAX_DELTAS)
    limit: int = Field(default=100, ge=1, le=500)


class SyncResult(BaseModel):
    client_note_id: str
    status: Literal["applied", "conflict", "rejected"]
    revision: int | None = None
    current: dict | None = None
    field: str | None = None
    reason: str | None = None


class SyncChange(BaseModel):
    client_note_id: str
    note_id: str
    op: Op
    revision: int
    deleted: bool
    title: str
    body: str | None = None
    folder: str | None = None
    properties: dict | None = None
    pinned: bool | None = None
    tags: list[str] | None = None
    updated_at: str | None = None


class SyncResponse(BaseModel):
    results: list[SyncResult]
    changes: list[SyncChange]
    cursor: int
    has_more: bool
