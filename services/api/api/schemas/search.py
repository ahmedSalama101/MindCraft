"""Search request and response bodies."""
from __future__ import annotations

import uuid
from datetime import datetime

from pydantic import BaseModel, Field


class SearchHit(BaseModel):
    note_id: uuid.UUID
    title: str
    snippet: str
    score: float
    folder: str
    updated_at: datetime
    tags: list[str] = Field(default_factory=list)


class SearchResponse(BaseModel):
    query: str
    mode: str
    #: True when a leg of the search was missing: no embedding provider configured, or no vectors yet.
    #: A person reading a partial answer is told, rather than quietly given less.
    partial: bool = False
    filters: dict
    items: list[SearchHit]
    took_ms: float
    limit: int
    offset: int


class SavedSearchCreate(BaseModel):
    name: str = Field(min_length=1, max_length=120)
    query: str = Field(min_length=1, max_length=300)


class SavedSearchOut(BaseModel):
    id: uuid.UUID
    name: str
    query: str
    created_at: datetime
