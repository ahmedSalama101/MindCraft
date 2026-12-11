"""Chunks and vectors against a real database. Needs PostgreSQL with pgvector."""
from __future__ import annotations

import uuid

from sqlalchemy import select
from sqlalchemy.orm import sessionmaker

from api.db.models import Chunk
from tests.helpers import auth, register
from tests.test_notes import create_note


def test_a_note_is_chunked_with_its_heading_path(db_client, db_engine):
    who = register(db_client, "retrieval-chunks@example.com")
    note = create_note(db_client, who, who["workspace_id"], title="Groceries")
    session = sessionmaker(bind=db_engine, future=True)()
    try:
        rows = session.execute(select(Chunk).where(Chunk.note_id == uuid.UUID(note["id"]))).scalars().all()
    finally:
        session.close()
    assert rows, "creating a note must leave chunks behind"
    assert rows[0].heading_path == ["Groceries"], "the heading path is what makes a chunk citable"
    assert "milk" in "".join(row.text for row in rows)


def test_chunks_are_workspace_scoped(db_client, db_engine):
    first = register(db_client, "retrieval-a@example.com")
    second = register(db_client, "retrieval-b@example.com")
    create_note(db_client, first, first["workspace_id"], title="Mine")
    session = sessionmaker(bind=db_engine, future=True)()
    try:
        rows = session.execute(select(Chunk).where(Chunk.workspace_id == uuid.UUID(second["workspace_id"]))).scalars().all()
    finally:
        session.close()
    assert rows == [], "one workspace must never see another's chunks"


def test_hybrid_search_without_a_provider_is_full_text_and_says_partial(db_client, monkeypatch):
    monkeypatch.delenv("EMBEDDING_API_KEY", raising=False)
    who = register(db_client, "retrieval-hybrid@example.com")
    create_note(db_client, who, who["workspace_id"], title="Groceries")

    response = db_client.get(
        f"/api/v1/workspaces/{who['workspace_id']}/search",
        params={"q": "milk", "mode": "hybrid"},
        headers=auth(who["access_token"]),
    )
    assert response.status_code == 200, response.text
    payload = response.json()
    assert payload["mode"] == "hybrid"
    assert payload["partial"] is True, "no provider means the vector leg was missing, and the answer must say so"
    assert [item["title"] for item in payload["items"]] == ["Groceries"]


def test_full_text_search_is_unchanged_and_not_partial(db_client):
    who = register(db_client, "retrieval-fts@example.com")
    create_note(db_client, who, who["workspace_id"], title="Groceries")
    payload = db_client.get(
        f"/api/v1/workspaces/{who['workspace_id']}/search",
        params={"q": "milk"},
        headers=auth(who["access_token"]),
    ).json()
    assert payload["mode"] == "fts"
    assert payload["partial"] is False
