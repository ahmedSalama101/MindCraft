"""Authentication and workspace authorization dependencies.

Every workspace route goes through require_workspace(), so the ownership check lives in one
place. A caller is either a session JWT or an API token; both become a Principal.
"""
from __future__ import annotations

import uuid
from dataclasses import dataclass
from datetime import datetime, timezone

from fastapi import Depends
from fastapi.security import HTTPAuthorizationCredentials, HTTPBearer
from sqlalchemy import select
from sqlalchemy.orm import Session

from api.core.errors import Forbidden, NotFound
from api.core.security import TokenError, decode_token, hash_refresh_token
from api.db.base import get_session
from api.db.models import ApiToken, Membership, Note, User, Workspace

_bearer = HTTPBearer(auto_error=False)

ALL_SCOPES = frozenset({"read", "write", "admin"})
ROLE_SCOPE = {"viewer": "read", "editor": "write", "owner": "admin"}
ROLE_RANK = {"viewer": 1, "editor": 2, "owner": 3}


@dataclass(frozen=True)
class Principal:
    user: User
    scopes: frozenset[str]
    kind: str  # "session" or "token"


@dataclass(frozen=True)
class NoteAccess:
    note: Note
    workspace: Workspace
    role: str
    principal: Principal


@dataclass(frozen=True)
class WorkspaceAccess:
    workspace: Workspace
    role: str
    principal: Principal


def _api_token_principal(session: Session, token: str) -> Principal:
    row = session.scalar(select(ApiToken).where(ApiToken.token_hash == hash_refresh_token(token)))
    if row is None:
        raise TokenError("Token is not valid")
    now = datetime.now(timezone.utc)
    if row.expires_at is not None and row.expires_at <= now:
        raise TokenError("Token has expired")
    user = session.get(User, row.user_id)
    if user is None:
        raise TokenError("Token is not valid")
    row.last_used_at = now
    session.commit()
    return Principal(user=user, scopes=frozenset(row.scopes or []), kind="token")


def get_principal(
    credentials: HTTPAuthorizationCredentials | None = Depends(_bearer),
    session: Session = Depends(get_session),
) -> Principal:
    if credentials is None or not credentials.credentials:
        raise TokenError("Authentication required")
    token = credentials.credentials
    if token.startswith("mc_"):
        return _api_token_principal(session, token)
    payload = decode_token(token)
    try:
        user_id = uuid.UUID(str(payload.get("sub")))
    except (TypeError, ValueError) as exc:
        raise TokenError("Token is not valid") from exc
    user = session.get(User, user_id)
    if user is None:
        raise TokenError("Token is not valid")
    scopes = frozenset(payload.get("scopes") or []) or ALL_SCOPES
    return Principal(user=user, scopes=scopes, kind="session")


def get_current_user(principal: Principal = Depends(get_principal)) -> User:
    return principal.user


def require_workspace(min_role: str = "viewer"):
    """Dependency factory: resolves the workspace, the caller's membership and their scopes."""
    if min_role not in ROLE_RANK:
        raise ValueError(f"Unknown role {min_role}")

    def dependency(
        workspace_id: uuid.UUID,
        principal: Principal = Depends(get_principal),
        session: Session = Depends(get_session),
    ) -> WorkspaceAccess:
        workspace = session.get(Workspace, workspace_id)
        if workspace is None or workspace.deleted_at is not None:
            raise NotFound("Workspace not found")
        membership = session.get(Membership, (workspace.id, principal.user.id))
        if membership is None:
            raise Forbidden("You do not have access to this workspace")
        if ROLE_RANK.get(membership.role, 0) < ROLE_RANK[min_role]:
            raise Forbidden(f"This action needs the {min_role} role")
        needed_scope = ROLE_SCOPE[min_role]
        if principal.kind == "token" and needed_scope not in principal.scopes:
            raise Forbidden(f"This token does not have the {needed_scope} scope")
        return WorkspaceAccess(workspace=workspace, role=membership.role, principal=principal)

    return dependency


def require_note(min_role: str = "viewer", *, allow_deleted: bool = False):
    """Same rules as require_workspace(), resolved from the note instead of the path workspace."""
    if min_role not in ROLE_RANK:
        raise ValueError(f"Unknown role {min_role}")

    def dependency(
        note_id: uuid.UUID,
        principal: Principal = Depends(get_principal),
        session: Session = Depends(get_session),
    ) -> NoteAccess:
        note = session.get(Note, note_id)
        if note is None:
            raise NotFound("Note not found")
        workspace = session.get(Workspace, note.workspace_id)
        if workspace is None or workspace.deleted_at is not None:
            raise NotFound("Note not found")
        membership = session.get(Membership, (workspace.id, principal.user.id))
        if membership is None:
            raise Forbidden("You do not have access to this note")
        if ROLE_RANK.get(membership.role, 0) < ROLE_RANK[min_role]:
            raise Forbidden(f"This action needs the {min_role} role")
        needed_scope = ROLE_SCOPE[min_role]
        if principal.kind == "token" and needed_scope not in principal.scopes:
            raise Forbidden(f"This token does not have the {needed_scope} scope")
        if note.deleted_at is not None and not allow_deleted:
            raise NotFound("Note not found")
        return NoteAccess(note=note, workspace=workspace, role=membership.role, principal=principal)

    return dependency
