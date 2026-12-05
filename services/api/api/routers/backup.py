"""Export a workspace as a PWA backup, and import one.

The JSON shape is the app's own (lib/backup.ts, version 2), so a backup taken on the phone imports
here and an export here restores into the app.
"""
from __future__ import annotations

import json

from fastapi import APIRouter, Depends, File, UploadFile
from fastapi.responses import JSONResponse
from sqlalchemy.orm import Session

from api.core.audit import record
from api.core.deps import WorkspaceAccess, require_workspace
from api.core.errors import AppError, Invalid
from api.db.base import get_session
from api.services.backup import MAX_IMPORT_BYTES, build_backup, import_backup

router = APIRouter(tags=["backup"])


@router.get("/workspaces/{workspace_id}/export")
def export_workspace(
    access: WorkspaceAccess = Depends(require_workspace("viewer")),
    session: Session = Depends(get_session),
) -> JSONResponse:
    payload = build_backup(session, access.workspace)
    filename = f"mindcraft-{access.workspace.name.replace(' ', '-').lower()}.json"
    return JSONResponse(content=payload, headers={"Content-Disposition": f'attachment; filename="{filename}"'})


@router.post("/workspaces/{workspace_id}/import")
async def import_workspace(
    access: WorkspaceAccess = Depends(require_workspace("editor")),
    session: Session = Depends(get_session),
    file: UploadFile = File(...),
) -> dict:
    raw = await file.read(MAX_IMPORT_BYTES + 1)
    if len(raw) > MAX_IMPORT_BYTES:
        raise AppError("That backup is larger than 300 MB", code="payload_too_large", status_code=413)
    try:
        payload = json.loads(raw.decode("utf-8"))
    except (UnicodeDecodeError, json.JSONDecodeError) as exc:
        raise Invalid("That file is not valid JSON") from exc
    result = import_backup(session, access.workspace, payload)
    record(
        session,
        "workspace.import",
        principal=access.principal,
        workspace_id=access.workspace.id,
        target_type="workspace",
        target_id=access.workspace.id,
        detail={"counts": {key: value for key, value in result.items() if isinstance(value, int)}},
    )
    session.commit()
    return result
