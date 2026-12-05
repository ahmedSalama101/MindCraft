"""Authentication and workspace authorization dependencies.

Every workspace route goes through require_workspace(), so the ownership check lives in one
place. A caller is either a session JWT or an API token; both become a Principal.
"""
from __future__ import annotations

import uuid
from dataclasses import dataclass
from datetime import UTC, datetime

from fastapi import Depends
from fastapi.security import HTTPAuthorizationCredentials, HTTPBearer
from sqlalchemy import select
from sqlalchemy.orm import Session

from api.core.config import get_settings
from api.core.errors import Forbidden, NotFound, TooManyRequests
from api.core.rate_limit import limiter
from api.core.security import TokenError, decode_token, hash_refresh_token
from api.db.base import get_session
from api.db.models import ApiToken, Membership, Note, User, Workspace

_bearer = HTTPBearer(auto_error=False)

ALL_SCOPES = frozenset({"read", "write", "admin"})
# One ordered ladder: holding a scope holds every scope below it. Expansion happens here, once,
# so no route has to know that a write token can read.
SCOPE_LADDER = {
    "read": frozenset({"read"}),
    "write": frozenset({"read", "write"}),
    "admin": frozenset({"read", "write", "admin"}),
}


def expand_scopes(scopes) -> frozenset[str]:
    """The stored scopes, widened down the ladder. Unknown names are dropped, not trusted."""
    return frozenset().union(*(SCOPE_LADDER.get(scope, frozenset()) for scope in scopes or ())) or frozenset()
ROLE_SCOPE = {"viewer": "read", "editor": "write", "owner": "admin"}
ROLE_RANK = {"viewer": 1, "editor": 2, "owner": 3}


@dataclass(frozen=True)
class Principal:
    user: User
    scopes: frozenset[str]
    kind: str  # "session" or "token"
    quota_key: str  # one API token, or one user's session; the unit the quota counts
    token_expires_at: datetime | None = None  # an API token's own expiry, so a child can never outlive it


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
    now = datetime.now(UTC)
    if row.expires_at is not None and row.expires_at <= now:
        raise TokenError("Token has expired")
    user = session.get(User, row.user_id)
    if user is None:
        raise TokenError("Token is not valid")
    row.last_used_at = now
    session.commit()
    return Principal(
        user=user,
        scopes=expand_scopes(row.scopes),
        kind="token",
        quota_key=f"token:{row.id}",
        token_expires_at=row.expires_at,
    )


def has_scope(principal: Principal, scope: str) -> bool:
    """The one question a route asks about scope. Every principal answers from its scopes: a
    session holds what its claim gave it (everything when nothing was claimed), a token holds
    whatever the ladder gave it."""
    return scope in principal.scopes


def _enforce_quota(principal: Principal, scope: str, limit: int, window_seconds: int) -> None:
    """Count this call against the principal's quota and refuse it when the quota is spent."""
    settings = get_settings()
    if not settings.rate_limit_enabled:
        return
    wait = limiter.hit(f"{scope}:{principal.quota_key}", limit, window_seconds)
    if wait > 0:
        raise TooManyRequests(
            "Too many requests. Slow down and try again shortly.",
            details={"scope": scope, "retry_after_seconds": int(wait) + 1},
            headers={"Retry-After": str(int(wait) + 1)},
        )


def _session_principal(session: Session, token: str) -> Principal:
    payload = decode_token(token)
    try:
        user_id = uuid.UUID(str(payload.get("sub")))
    except (TypeError, ValueError) as exc:
        raise TokenError("Token is not valid") from exc
    user = session.get(User, user_id)
    if user is None:
        raise TokenError("Token is not valid")
    # No claim at all keeps the full ladder; a claim the ladder does not know holds nothing.
    claimed = payload.get("scopes")
    scopes = ALL_SCOPES if claimed is None else expand_scopes(claimed)
    return Principal(user=user, scopes=scopes, kind="session", quota_key=f"user:{user.id}")


def get_principal(
    credentials: HTTPAuthorizationCredentials | None = Depends(_bearer),
    session: Session = Depends(get_session),
) -> Principal:
    if credentials is None or not credentials.credentials:
        raise TokenError("Authentication required")
    token = credentials.credentials
    if token.startswith("mc_"):
        principal = _api_token_principal(session, token)
    else:
        principal = _session_principal(session, token)
    # FastAPI caches this dependency per request, so one request counts once.
    _enforce_quota(principal, "api:request", get_settings().rate_limit_token_per_minute, 60)
    return principal


def require_upload_quota(principal: Principal = Depends(get_principal)) -> Principal:
    """A tighter quota for uploads, which cost disk or bucket space rather than just CPU."""
    settings = get_settings()
    _enforce_quota(principal, "api:upload", settings.rate_limit_uploads_per_hour, 3600)
    return principal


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
