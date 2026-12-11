"""Ingestion and hybrid search: the two places chunks and vectors are used.

Ingestion is best-effort by design. A note that cannot be embedded is still a note: the write has already
committed, and a provider outage must never turn into a failed save. Search says `partial` when a leg was
missing, so the person is told what they are reading rather than quietly given less.
"""
from __future__ import annotations

import logging
import uuid

from sqlalchemy import delete, select
from sqlalchemy.orm import Session

from api.db.models import Chunk, Embedding, Note
from api.services import embeddings
from api.services.chunking import chunks_for
from api.services.fusion import fuse

log = logging.getLogger(__name__)


def index_note(session: Session, note: Note) -> int:
    """Replace this note's chunks and vectors. Returns how many chunks it now has."""
    session.execute(delete(Chunk).where(Chunk.note_id == note.id))
    if note.deleted_at is not None:
        session.commit()
        return 0
    pieces = chunks_for(note.body or "")
    if not pieces:
        session.commit()
        return 0
    rows = [
        Chunk(
            workspace_id=note.workspace_id,
            note_id=note.id,
            ordinal=piece.ordinal,
            text=piece.text,
            char_start=piece.char_start,
            char_end=piece.char_end,
            heading_path=list(piece.heading_path),
        )
        for piece in pieces
    ]
    session.add_all(rows)
    session.flush()

    p = embeddings.provider()
    if p is not None:
        vectors = embeddings.embed([row.text for row in rows], p)
        generation = embeddings.generation_for(p)
        session.add_all(
            Embedding(
                chunk_id=row.id,
                workspace_id=note.workspace_id,
                model=p.model,
                dimensions=p.dimensions,
                generation=generation,
                embedding=vector,
            )
            for row, vector in zip(rows, vectors, strict=True)
        )
    session.commit()
    return len(rows)


def index_note_safe(session: Session, note: Note) -> None:
    """Index a note without ever failing the write that produced it."""
    try:
        index_note(session, note)
    except Exception:  # a provider outage is not a reason to lose a note
        session.rollback()
        log.warning("note %s could not be indexed; search will report it as partial", note.id, exc_info=False)


def vector_search(session: Session, workspace_id: uuid.UUID, query_vector: list[float], limit: int) -> list[str]:
    """Note ids by their best chunk, nearest first, in the current generation only."""
    p = embeddings.provider()
    if p is None:
        return []
    generation = embeddings.generation_for(p)
    rows = session.execute(
        select(Chunk.note_id, Embedding.embedding.cosine_distance(query_vector).label("distance"))
        .join(Embedding, Embedding.chunk_id == Chunk.id)
        .where(Chunk.workspace_id == workspace_id, Embedding.generation == generation)
        .order_by("distance")
        .limit(limit * 4)
    ).all()
    ranked: list[str] = []
    for note_id, _distance in rows:
        key = str(note_id)
        if key not in ranked:
            ranked.append(key)
        if len(ranked) >= limit:
            break
    return ranked


def fuse_note_ids(fts_ids: list[str], vector_ids: list[str]) -> list[tuple[str, float]]:
    return fuse([fts_ids, vector_ids])


def snippet_for(session: Session, note_id: uuid.UUID, query: str) -> str:
    """The chunk that best answers the query, which is a better snippet than the first line of the note."""
    rows = session.scalars(select(Chunk).where(Chunk.note_id == note_id).order_by(Chunk.ordinal)).all()
    if not rows:
        return ""
    terms = [t for t in query.lower().split() if len(t) > 1]
    best = max(rows, key=lambda row: sum(row.text.lower().count(term) for term in terms))
    text = " ".join(best.text.split())
    return text[:240]
