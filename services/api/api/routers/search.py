"""Full-text search over notes, with tag and path filters, ranking and snippets.

The query runs against `to_tsvector('simple', title || ' ' || body)`, the same expression the GIN
index from migration 0001 covers, so Postgres can use the index instead of scanning the table.
"""
from __future__ import annotations

import time
import uuid

from fastapi import APIRouter, Depends, Query, Response
from sqlalchemy import Float, func, or_, select
from sqlalchemy.orm import Session

from api.core.deps import Principal, WorkspaceAccess, get_principal, require_workspace
from api.core.errors import Conflict, Invalid, NotFound
from api.db.base import get_session
from api.db.models import Note, NoteTag, SavedSearch, Tag
from api.schemas.search import SavedSearchCreate, SavedSearchOut, SearchHit, SearchResponse
from api.services.search import parse_query, plain_snippet, quote_terms, snippet_options

router = APIRouter(tags=["search"])

MAX_LIMIT = 100
MAX_OFFSET = 1000


def _run_search(session: Session, workspace_id: uuid.UUID, raw_query: str, limit: int, offset: int) -> SearchResponse:
    started = time.perf_counter()
    parsed = parse_query(raw_query)
    tsv = func.to_tsvector("simple", Note.title + " " + Note.body)
    statement = select(Note).where(Note.workspace_id == workspace_id, Note.deleted_at.is_(None))

    tsquery = None
    if parsed["text"]:
        tsquery = func.websearch_to_tsquery("simple", quote_terms(parsed["text"]))
        statement = statement.where(tsv.op("@@")(tsquery))
    for tag in parsed["tags"]:
        statement = statement.where(
            Note.id.in_(select(NoteTag.note_id).join(Tag, Tag.id == NoteTag.tag_id).where(Tag.name == tag))
        )
    for path in parsed["paths"]:
        statement = statement.where(or_(Note.folder == path, Note.folder.like(f"{path}/%")))

    if tsquery is not None:
        score = func.ts_rank_cd(tsv, tsquery)
        headline = func.ts_headline("simple", Note.body, tsquery, snippet_options())
        statement = statement.add_columns(score.label("score"), headline.label("headline"))
        statement = statement.order_by(score.desc(), Note.updated_at.desc())
    else:
        statement = statement.add_columns(
            func.cast(0.0, Float).label("score"), Note.body.label("headline")
        )
        statement = statement.order_by(Note.updated_at.desc())

    rows = session.execute(statement.limit(limit).offset(offset)).all()
    note_ids = [row[0].id for row in rows]
    tags_by_note: dict[uuid.UUID, list[str]] = {note_id: [] for note_id in note_ids}
    if note_ids:
        for note_id, name in session.execute(
            select(NoteTag.note_id, Tag.name)
            .join(Tag, Tag.id == NoteTag.tag_id)
            .where(NoteTag.note_id.in_(note_ids))
            .order_by(Tag.name)
        ).all():
            tags_by_note[note_id].append(name)

    hits = [
        SearchHit(
            note_id=note.id,
            title=note.title,
            snippet=plain_snippet(headline),
            score=float(score),
            folder=note.folder,
            updated_at=note.updated_at,
            tags=tags_by_note.get(note.id, []),
        )
        for note, score, headline in rows
    ]
    return SearchResponse(
        query=raw_query,
        mode="fts",
        filters={"tags": parsed["tags"], "paths": parsed["paths"], "text": parsed["text"]},
        items=hits,
        took_ms=round((time.perf_counter() - started) * 1000, 2),
        limit=limit,
        offset=offset,
    )


@router.get("/workspaces/{workspace_id}/search", response_model=SearchResponse)
def search(
    access: WorkspaceAccess = Depends(require_workspace("viewer")),
    session: Session = Depends(get_session),
    q: str = Query(default="", max_length=300),
    mode: str = Query(default="fts"),
    limit: int = Query(default=20, ge=1, le=MAX_LIMIT),
    offset: int = Query(default=0, ge=0, le=MAX_OFFSET),
) -> SearchResponse:
    if mode not in {"fts", "hybrid"}:
        raise Invalid("mode must be fts or hybrid")
    if mode == "hybrid":
        raise Invalid("Hybrid search needs embeddings, which arrive in Phase 2; use mode=fts")
    return _run_search(session, access.workspace.id, q, limit, offset)


@router.get("/workspaces/{workspace_id}/search/saved", response_model=list[SavedSearchOut])
def list_saved(
    access: WorkspaceAccess = Depends(require_workspace("viewer")),
    principal: Principal = Depends(get_principal),
    session: Session = Depends(get_session),
) -> list[SavedSearchOut]:
    rows = session.scalars(
        select(SavedSearch)
        .where(SavedSearch.workspace_id == access.workspace.id, SavedSearch.user_id == principal.user.id)
        .order_by(SavedSearch.created_at)
    ).all()
    return [SavedSearchOut(id=row.id, name=row.name, query=row.query, created_at=row.created_at) for row in rows]


@router.post("/workspaces/{workspace_id}/search/saved", response_model=SavedSearchOut, status_code=201)
def create_saved(
    body: SavedSearchCreate,
    access: WorkspaceAccess = Depends(require_workspace("editor")),
    principal: Principal = Depends(get_principal),
    session: Session = Depends(get_session),
) -> SavedSearchOut:
    clash = session.scalar(
        select(SavedSearch.id).where(
            SavedSearch.workspace_id == access.workspace.id,
            SavedSearch.user_id == principal.user.id,
            func.lower(SavedSearch.name) == body.name.lower(),
        )
    )
    if clash is not None:
        raise Conflict("A saved search with that name already exists")
    row = SavedSearch(workspace_id=access.workspace.id, user_id=principal.user.id, name=body.name, query=body.query)
    session.add(row)
    session.commit()
    return SavedSearchOut(id=row.id, name=row.name, query=row.query, created_at=row.created_at)


@router.get("/workspaces/{workspace_id}/search/saved/{saved_id}/run", response_model=SearchResponse)
def run_saved(
    saved_id: uuid.UUID,
    access: WorkspaceAccess = Depends(require_workspace("viewer")),
    principal: Principal = Depends(get_principal),
    session: Session = Depends(get_session),
    limit: int = Query(default=20, ge=1, le=MAX_LIMIT),
    offset: int = Query(default=0, ge=0, le=MAX_OFFSET),
) -> SearchResponse:
    row = session.get(SavedSearch, saved_id)
    if row is None or row.workspace_id != access.workspace.id or row.user_id != principal.user.id:
        raise NotFound("Saved search not found")
    return _run_search(session, access.workspace.id, row.query, limit, offset)


@router.delete("/workspaces/{workspace_id}/search/saved/{saved_id}", status_code=204)
def delete_saved(
    saved_id: uuid.UUID,
    access: WorkspaceAccess = Depends(require_workspace("editor")),
    principal: Principal = Depends(get_principal),
    session: Session = Depends(get_session),
) -> Response:
    row = session.get(SavedSearch, saved_id)
    if row is None or row.workspace_id != access.workspace.id or row.user_id != principal.user.id:
        raise NotFound("Saved search not found")
    session.delete(row)
    session.commit()
    return Response(status_code=204)
