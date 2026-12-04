"""API tokens: created once, stored hashed, revocable immediately.

A token can never hold more than the token that made it. Managing tokens (creating, listing,
revoking) with an API token requires the admin scope, so a read-only token cannot widen itself or
interfere with anyone else's credentials. A session JWT is the user acting directly and keeps the
full set of privileges.
"""
from __future__ import annotations

import uuid
from datetime import datetime, timedelta, timezone

from fastapi import APIRouter, Depends, Response, status
from sqlalchemy import select
from sqlalchemy.orm import Session

from api.core.deps import Principal, get_principal
from api.core.errors import Forbidden, NotFound
from api.core.security import new_api_token
from api.db.base import get_session
from api.db.models import ApiToken
from api.schemas.auth import ApiTokenCreate, ApiTokenCreated, ApiTokenInfo

router = APIRouter(prefix="/tokens", tags=["tokens"])

TOKEN_MANAGEMENT_SCOPE = "admin"


def _require_token_management(principal: Principal) -> None:
    """A session acts as the user. A token must carry the admin scope to touch credentials."""
    if principal.kind != "token":
        return
    if TOKEN_MANAGEMENT_SCOPE not in principal.scopes:
        raise Forbidden("Managing API tokens needs a token with the admin scope")


def _refuse_escalation(principal: Principal, requested: list[str]) -> None:
    """A token can only pass on scopes it already holds."""
    if principal.kind != "token":
        return
    beyond = sorted(set(requested) - set(principal.scopes))
    if beyond:
        raise Forbidden(f"A token cannot grant scopes it does not have: {', '.join(beyond)}")


@router.post("", response_model=ApiTokenCreated, status_code=status.HTTP_201_CREATED)
def create_token(
    body: ApiTokenCreate,
    principal: Principal = Depends(get_principal),
    session: Session = Depends(get_session),
) -> ApiTokenCreated:
    _require_token_management(principal)
    _refuse_escalation(principal, body.scopes)
    plaintext, hashed = new_api_token()
    expires_at = None
    if body.expires_in_days is not None:
        expires_at = datetime.now(timezone.utc) + timedelta(days=body.expires_in_days)
    row = ApiToken(
        user_id=principal.user.id,
        name=body.name,
        token_hash=hashed,
        scopes=body.scopes,
        expires_at=expires_at,
    )
    session.add(row)
    session.commit()
    return ApiTokenCreated(
        id=row.id, name=row.name, scopes=list(row.scopes), token=plaintext, expires_at=row.expires_at
    )


@router.get("", response_model=list[ApiTokenInfo])
def list_tokens(
    principal: Principal = Depends(get_principal),
    session: Session = Depends(get_session),
) -> list[ApiTokenInfo]:
    _require_token_management(principal)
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
    _require_token_management(principal)
    row = session.get(ApiToken, token_id)
    if row is None or row.user_id != principal.user.id:
        raise NotFound("Token not found")
    session.delete(row)
    session.commit()
    return Response(status_code=status.HTTP_204_NO_CONTENT)
