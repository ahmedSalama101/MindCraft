"""Attachments: upload, download, delete.

Bytes live behind a content hash, so identical files are stored once and referenced as many times
as they are attached. Downloads always arrive as a file, never as a rendered page.
"""
from __future__ import annotations

import uuid
from datetime import UTC, datetime
from urllib.parse import quote

from fastapi import APIRouter, Depends, File, Query, Response, UploadFile, status
from sqlalchemy import select
from sqlalchemy.orm import Session

from api.core.audit import record
from api.core.config import get_settings
from api.core.deps import NoteAccess, Principal, get_principal, has_scope, require_note, require_upload_quota
from api.core.errors import AppError, Forbidden, NotFound
from api.db.base import get_session
from api.db.models import Attachment, Membership, Workspace
from api.schemas.attachments import AttachmentMeta
from api.services.filetypes import clean_filename, is_inline_safe, sniff
from api.services.purge import delete_bytes_after_commit
from api.services.storage import StorageError, put_bytes, read_bytes, sha256_of

router = APIRouter(tags=["attachments"])

ROLE_RANK = {"viewer": 1, "editor": 2, "owner": 3}


def _meta(row: Attachment) -> AttachmentMeta:
    return AttachmentMeta(
        id=row.id,
        note_id=row.note_id,
        filename=row.filename,
        mime_type=row.mime_type,
        byte_size=row.byte_size,
        sha256=row.sha256,
        created_at=row.created_at,
        url=f"/api/v1/attachments/{row.id}",
    )


def _attachment_for(
    session: Session,
    principal: Principal,
    attachment_id: uuid.UUID,
    *,
    min_role: str = "viewer",
    allow_deleted: bool = False,
) -> Attachment:
    row = session.get(Attachment, attachment_id)
    if row is None or (row.deleted_at is not None and not allow_deleted):
        raise NotFound("Attachment not found")
    workspace = session.get(Workspace, row.workspace_id)
    if workspace is None or workspace.deleted_at is not None:
        raise NotFound("Attachment not found")
    membership = session.get(Membership, (workspace.id, principal.user.id))
    if membership is None:
        raise Forbidden("You do not have access to this attachment")
    if ROLE_RANK.get(membership.role, 0) < ROLE_RANK[min_role]:
        raise Forbidden(f"This action needs the {min_role} role")
    # The download route needs read scope like every other read route. This check used to hang
    # off min_role != "viewer", which meant a token with no scope at all could download bytes.
    if not has_scope(principal, "read"):
        raise Forbidden("This token does not have the read scope")
    if principal.kind == "token" and min_role != "viewer" and not has_scope(principal, "write"):
        raise Forbidden("This token does not have the write scope")
    return row


@router.post("/notes/{note_id}/attachments", response_model=AttachmentMeta, status_code=status.HTTP_201_CREATED)
async def upload_attachment(
    access: NoteAccess = Depends(require_note("editor")),
    _quota: Principal = Depends(require_upload_quota),
    session: Session = Depends(get_session),
    file: UploadFile = File(...),
) -> AttachmentMeta:
    settings = get_settings()
    limit_bytes = settings.max_upload_mb * 1024 * 1024
    data = await file.read(limit_bytes + 1)
    if len(data) > limit_bytes:
        raise AppError(
            f"File is larger than {settings.max_upload_mb} MB", code="payload_too_large", status_code=413
        )
    filename = clean_filename(file.filename or "file")
    detected = sniff(data, filename)
    if detected is None:
        raise AppError(
            "That file type is not accepted; send an image, PDF, text, Markdown, DOCX or ZIP",
            code="unsupported_type",
            status_code=422,
        )
    digest = sha256_of(data)
    key = put_bytes(data, digest)
    row = Attachment(
        workspace_id=access.workspace.id,
        note_id=access.note.id,
        filename=filename,
        mime_type=detected,
        byte_size=len(data),
        sha256=digest,
        storage_key=key,
    )
    session.add(row)
    record(
        session,
        "attachment.upload",
        principal=access.principal,
        workspace_id=row.workspace_id,
        target_type="attachment",
        target_id=row.id,
        detail={"filename": row.filename, "byte_size": row.byte_size},
    )
    session.commit()
    return _meta(row)


@router.get("/attachments/{attachment_id}")
def download_attachment(
    attachment_id: uuid.UUID,
    principal: Principal = Depends(get_principal),
    session: Session = Depends(get_session),
    inline: bool = Query(default=False),
) -> Response:
    row = _attachment_for(session, principal, attachment_id)
    try:
        data = read_bytes(row.storage_key)
    except StorageError as exc:
        raise NotFound("Stored bytes are missing") from exc
    disposition = "inline" if (inline and is_inline_safe(row.mime_type)) else "attachment"
    ascii_name = row.filename.encode("ascii", "replace").decode().replace('"', "")
    return Response(
        content=data,
        media_type=row.mime_type,
        headers={
            "Content-Disposition": f"{disposition}; filename=\"{ascii_name}\"; filename*=UTF-8''{quote(row.filename)}",
            "X-Content-Type-Options": "nosniff",
            "Content-Length": str(len(data)),
            "Cache-Control": "private, max-age=60",
        },
    )


@router.delete("/attachments/{attachment_id}", status_code=status.HTTP_204_NO_CONTENT)
def delete_attachment(
    attachment_id: uuid.UUID,
    principal: Principal = Depends(get_principal),
    session: Session = Depends(get_session),
    purge: bool = Query(default=False),
) -> Response:
    row = _attachment_for(session, principal, attachment_id, min_role="editor", allow_deleted=purge)
    if not purge:
        row.deleted_at = datetime.now(UTC)
        record(
            session,
            "attachment.delete",
            principal=principal,
            workspace_id=row.workspace_id,
            target_type="attachment",
            target_id=row.id,
        )
        session.commit()
        return Response(status_code=status.HTTP_204_NO_CONTENT)
    key = row.storage_key
    workspace_id = row.workspace_id
    attachment_id = row.id
    session.delete(row)
    session.flush()
    still_used = session.scalar(select(Attachment.id).where(Attachment.storage_key == key).limit(1))
    record(
        session,
        "attachment.purge",
        principal=principal,
        workspace_id=workspace_id,
        target_type="attachment",
        target_id=attachment_id,
    )
    session.commit()
    if still_used is None:
        # Rows are committed; only now may the bytes go.
        delete_bytes_after_commit(session, {key}, workspace_id)
    return Response(status_code=status.HTTP_204_NO_CONTENT)
