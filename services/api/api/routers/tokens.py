"""API tokens: created once, stored hashed, revocable immediately."""
from __future__ import annotations

import uuid
from datetime import UTC, datetime, timedelta

from fastapi import APIRouter, Depends, Response, status
from sqlalchemy import select
from sqlalchemy.orm import Session

from api.core.audit import record
from api.core.deps import Principal, get_principal, has_scope
from api.core.errors import Forbidden, NotFound
from api.core.security import new_api_token
from api.db.base import get_session
from api.db.models import ApiToken
from api.schemas.auth import ApiTokenCreate, ApiTokenCreated, ApiTokenInfo

router = APIRouter(prefix="/tokens", tags=["tokens"])


@router.post("", response_model=ApiTokenCreated, status_code=status.HTTP_201_CREATED)
def create_token(
    body: ApiTokenCreate,
    principal: Principal = Depends(get_principal),
    session: Session = Depends(get_session),
) -> ApiTokenCreated:
    # A caller hands on only what it holds, token or session alike: otherwise a read token, or a
    # session whose claim says read, mints an admin token and the claim means nothing.
    excess = sorted(scope for scope in body.scopes if not has_scope(principal, scope))
    if excess:
        raise Forbidden(f"This credential cannot create a token with the {', '.join(excess)} scope")
    plaintext, hashed = new_api_token()
    now = datetime.now(UTC)
    expires_at = None
    if body.expires_in_days is not None:
        expires_at = now + timedelta(days=body.expires_in_days)
    # A child can never outlive its parent: otherwise a short-lived token mints a long-lived one.
    if principal.token_expires_at is not None and (
        expires_at is None or expires_at > principal.token_expires_at
    ):
        expires_at = principal.token_expires_at
    row = ApiToken(
        user_id=principal.user.id,
        name=body.name,
        token_hash=hashed,
        scopes=body.scopes,
        expires_at=expires_at,
    )
    session.add(row)
    record(
        session,
        "token.create",
        principal=principal,
        target_type="api_token",
        target_id=row.id,
        detail={"scopes": sorted(row.scopes), "expires_at": row.expires_at.isoformat() if row.expires_at else None},
    )
    session.commit()
    return ApiTokenCreated(
        id=row.id, name=row.name, scopes=list(row.scopes), token=plaintext, expires_at=row.expires_at
    )


@router.get("", response_model=list[ApiTokenInfo])
def list_tokens(
    principal: Principal = Depends(get_principal),
    session: Session = Depends(get_session),
) -> list[ApiTokenInfo]:
    if not has_scope(principal, "read"):
        raise Forbidden("The read scope is required")
    rows = session.scalars(
        select(ApiToken).where(ApiToken.user_id == principal.user.id).order_by(ApiToken.created_at.desc())
    ).all()
    return [
        ApiTokenInfo(
            id=row.id,
            name=row.name,
            scopes=list(row.scopes or []),
            created_at=row.created_at,
            last_used_at=row.last_used_at,
            expires_at=row.expires_at,
        )
        for row in rows
    ]


@router.delete("/{token_id}", status_code=status.HTTP_204_NO_CONTENT)
def revoke_token(
    token_id: uuid.UUID,
    principal: Principal = Depends(get_principal),
    session: Session = Depends(get_session),
) -> Response:
    if not has_scope(principal, "write"):
        raise Forbidden("The write scope is required")
    row = session.get(ApiToken, token_id)
    if row is None or row.user_id != principal.user.id:
        raise NotFound("Token not found")
    record(session, "token.revoke", principal=principal, target_type="api_token", target_id=row.id)
    session.delete(row)
    session.commit()
    return Response(status_code=status.HTTP_204_NO_CONTENT)
