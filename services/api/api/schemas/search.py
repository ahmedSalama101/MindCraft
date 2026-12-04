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
