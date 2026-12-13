"""The batch sync endpoint (ADR-0030).

One call carries the deltas a device wants applied and returns the changes it has not seen. The
workspace comes from the path and is checked against membership, so a token cannot name a workspace
it is not in; the caller needs the editor role because the call can write.
"""
from __future__ import annotations

from fastapi import APIRouter, Depends
from sqlalchemy.orm import Session

from api.core.deps import WorkspaceAccess, require_workspace
from api.db.base import get_session
from api.schemas.sync import SyncRequest, SyncResponse
from api.services.sync import apply_delta, changes_since

router = APIRouter(tags=["sync"])


@router.post("/workspaces/{workspace_id}/sync", response_model=SyncResponse)
def sync(
    body: SyncRequest,
    access: WorkspaceAccess = Depends(require_workspace("editor")),
    session: Session = Depends(get_session),
) -> SyncResponse:
    results = [
        apply_delta(session, access.workspace, access.principal, delta, body.client_id)
        for delta in body.deltas
    ]
    changes, cursor, has_more = changes_since(session, access.workspace, body.since, body.limit)
    return SyncResponse(results=results, changes=changes, cursor=cursor, has_more=has_more)
