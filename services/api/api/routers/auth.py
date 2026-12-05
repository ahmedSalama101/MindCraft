"""Register, login, refresh, logout and me. Access tokens are short lived; refresh tokens rotate."""
from __future__ import annotations

from datetime import UTC, datetime, timedelta

from fastapi import APIRouter, Depends, Request, Response, status
from sqlalchemy import select
from sqlalchemy.orm import Session

from api.core.audit import record
from api.core.config import get_settings
from api.core.deps import Principal, get_principal
from api.core.errors import Conflict, Forbidden, Invalid, TooManyRequests
from api.core.rate_limit import client_ip, limiter
from api.core.security import (
    TokenError,
    create_access_token,
    hash_password,
    hash_refresh_token,
    needs_rehash,
    new_refresh_token,
    verify_password,
)
from api.db.base import get_session
from api.db.models import AuditLog, Membership, RefreshToken, User, Workspace
from api.schemas.auth import (
    ChangePasswordRequest,
    LoginRequest,
    MembershipOut,
    MeOut,
    RefreshRequest,
    RegisterRequest,
    TokenPair,
)

router = APIRouter(prefix="/auth", tags=["auth"])


def _enforce_limit(request: Request, scope: str, subject: str, limit: int, window_seconds: int) -> None:
    """Refuse the call when this subject is over its limit, and say how long to wait."""
    settings = get_settings()
    if not settings.rate_limit_enabled:
        return
    wait = limiter.hit(f"{scope}:{subject}", limit, window_seconds)
    if wait > 0:
        raise TooManyRequests(
            "Too many attempts. Try again shortly.",
            details={"scope": scope, "retry_after_seconds": int(wait) + 1},
            headers={"Retry-After": str(int(wait) + 1)},
        )


def _request_ip(request: Request) -> str:
    return client_ip(request.headers.get("x-forwarded-for"), request.client.host if request.client else None)


def _issue_pair(session: Session, user: User) -> TokenPair:
    settings = get_settings()
    now = datetime.now(UTC)
    plaintext, hashed = new_refresh_token()
    session.add(
        RefreshToken(
            user_id=user.id,
            token_hash=hashed,
            expires_at=now + timedelta(days=settings.refresh_token_ttl_days),
        )
    )
    user.last_seen_at = now
    session.commit()
    return TokenPair(
        access_token=create_access_token(user.id),
        refresh_token=plaintext,
        expires_in=settings.access_token_ttl_minutes * 60,
    )


@router.post("/register", response_model=TokenPair, status_code=status.HTTP_201_CREATED)
def register(body: RegisterRequest, request: Request, session: Session = Depends(get_session)) -> TokenPair:
    settings = get_settings()
    _enforce_limit(request, "register:ip", _request_ip(request), settings.rate_limit_register_per_ip, settings.rate_limit_register_window_seconds)
    existing = session.scalar(select(User).where(User.email == body.email))
    if existing is not None:
        raise Conflict("An account with this email already exists")
    user = User(email=body.email, password_hash=hash_password(body.password), display_name=body.display_name)
    session.add(user)
    session.flush()
    workspace = Workspace(name=body.workspace_name, owner_id=user.id)
    session.add(workspace)
    session.flush()
    session.add(Membership(workspace_id=workspace.id, user_id=user.id, role="owner"))
    session.add(AuditLog(workspace_id=workspace.id, actor_id=user.id, action="user.register"))
    return _issue_pair(session, user)


@router.post("/login", response_model=TokenPair)
def login(body: LoginRequest, request: Request, session: Session = Depends(get_session)) -> TokenPair:
    settings = get_settings()
    # Two windows: one address cannot try many accounts, and one account cannot be guessed at
    # from many addresses.
    _enforce_limit(request, "login:ip", _request_ip(request), settings.rate_limit_login_per_ip, settings.rate_limit_login_window_seconds)
    _enforce_limit(request, "login:account", body.email.lower(), settings.rate_limit_login_per_account, settings.rate_limit_login_window_seconds)
    user = session.scalar(select(User).where(User.email == body.email))
    if user is None or not verify_password(body.password, user.password_hash):
        raise TokenError("Email or password is incorrect")
    if needs_rehash(user.password_hash or ""):
        user.password_hash = hash_password(body.password)
    return _issue_pair(session, user)


@router.post("/refresh", response_model=TokenPair)
def refresh(body: RefreshRequest, request: Request, session: Session = Depends(get_session)) -> TokenPair:
    settings = get_settings()
    _enforce_limit(request, "refresh:ip", _request_ip(request), settings.rate_limit_refresh_per_ip, settings.rate_limit_refresh_window_seconds)
    settings = get_settings()
    now = datetime.now(UTC)
    row = session.scalar(select(RefreshToken).where(RefreshToken.token_hash == hash_refresh_token(body.refresh_token)))
    if row is None or row.revoked_at is not None or row.expires_at <= now:
        raise TokenError("Refresh token is not valid")
    user = session.get(User, row.user_id)
    if user is None:
        raise TokenError("Refresh token is not valid")
    plaintext, hashed = new_refresh_token()
    row.revoked_at = now
    row.replaced_by_hash = hashed
    session.add(
        RefreshToken(
            user_id=user.id,
            token_hash=hashed,
            expires_at=now + timedelta(days=settings.refresh_token_ttl_days),
        )
    )
    session.commit()
    return TokenPair(
        access_token=create_access_token(user.id),
        refresh_token=plaintext,
        expires_in=settings.access_token_ttl_minutes * 60,
    )


@router.post("/logout", status_code=status.HTTP_204_NO_CONTENT)
def logout(body: RefreshRequest, session: Session = Depends(get_session)) -> Response:
    row = session.scalar(select(RefreshToken).where(RefreshToken.token_hash == hash_refresh_token(body.refresh_token)))
    if row is not None and row.revoked_at is None:
        row.revoked_at = datetime.now(UTC)
        session.commit()
    return Response(status_code=status.HTTP_204_NO_CONTENT)


@router.post("/change-password", response_model=TokenPair)
def change_password(
    body: ChangePasswordRequest,
    request: Request,
    principal: Principal = Depends(get_principal),
    session: Session = Depends(get_session),
) -> TokenPair:
    """For a signed-in user who knows the current password. There is no reset: nothing here can mail one.

    Every refresh token the user holds is revoked and a fresh pair is returned for this session, so
    other devices drop out once their short access token expires.
    """
    if principal.kind != "session":
        raise Forbidden("Change the password from a signed-in session, not with an API token")
    settings = get_settings()
    _enforce_limit(
        request,
        "change-password:account",
        str(principal.user.id),
        settings.rate_limit_login_per_account,
        settings.rate_limit_login_window_seconds,
    )
    user = principal.user
    if not verify_password(body.current_password, user.password_hash):
        raise Forbidden("Current password is incorrect", code="invalid_current_password")
    if body.new_password == body.current_password:
        raise Invalid("The new password must be different from the current one")
    user.password_hash = hash_password(body.new_password)
    now = datetime.now(UTC)
    for row in session.scalars(
        select(RefreshToken).where(RefreshToken.user_id == user.id, RefreshToken.revoked_at.is_(None))
    ).all():
        row.revoked_at = now
    record(session, "user.password_change", principal=principal, target_type="user", target_id=user.id)
    return _issue_pair(session, user)


@router.get("/me", response_model=MeOut)
def me(principal: Principal = Depends(get_principal), session: Session = Depends(get_session)) -> MeOut:
    rows = session.execute(
        select(Workspace.id, Workspace.name, Membership.role)
        .join(Membership, Membership.workspace_id == Workspace.id)
        .where(Membership.user_id == principal.user.id, Workspace.deleted_at.is_(None))
        .order_by(Workspace.created_at)
    ).all()
    return MeOut(
        id=principal.user.id,
        email=principal.user.email,
        display_name=principal.user.display_name,
        workspaces=[MembershipOut(id=row[0], name=row[1], role=row[2]) for row in rows],
    )
