"""Register, login, refresh, logout and me. Access tokens are short lived; refresh tokens rotate."""
from __future__ import annotations

from datetime import datetime, timedelta, timezone

from fastapi import APIRouter, Depends, Request, Response, status
from sqlalchemy import select
from sqlalchemy.orm import Session

from api.core.config import get_settings
from api.core.deps import Principal, get_principal
from api.core.errors import Conflict, RateLimited
from api.core.rate_limit import client_address, get_limiter, login_keys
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
    LoginRequest,
    MeOut,
    MembershipOut,
    RefreshRequest,
    RegisterRequest,
    TokenPair,
)

router = APIRouter(prefix="/auth", tags=["auth"])


def _issue_pair(session: Session, user: User) -> TokenPair:
    settings = get_settings()
    now = datetime.now(timezone.utc)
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
    if settings.rate_limit_enabled:
        decision = get_limiter().hit(
            f"register:request:{client_address(request, settings)}",
            settings.register_ip_limit,
            settings.auth_rate_window_seconds,
        )
        if not decision.allowed:
            raise RateLimited(retry_after=decision.retry_after)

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
    limiter = get_limiter()
    request_key = account_key = ""
    if settings.rate_limit_enabled:
        request_key, account_key = login_keys(request, body.email, settings)
        decision = limiter.hit(request_key, settings.login_ip_limit, settings.auth_rate_window_seconds)
        if not decision.allowed:
            raise RateLimited(retry_after=decision.retry_after)
        # Checked before the account is read, and keyed by address as well as account, so a lock
        # reveals nothing about whether the account exists and cannot be used to lock a user out.
        locked = limiter.locked_for(account_key)
        if locked:
            raise RateLimited(retry_after=locked)

    user = session.scalar(select(User).where(User.email == body.email))
    if user is None or not verify_password(body.password, user.password_hash):
        if settings.rate_limit_enabled:
            decision = limiter.failure(
                account_key,
                settings.login_account_failure_limit,
                settings.auth_rate_window_seconds,
                settings.login_lockout_seconds,
            )
            if not decision.allowed:
                raise RateLimited(retry_after=decision.retry_after)
        raise TokenError("Email or password is incorrect")
    if settings.rate_limit_enabled:
        limiter.clear_key(account_key)
    if needs_rehash(user.password_hash or ""):
        user.password_hash = hash_password(body.password)
    return _issue_pair(session, user)


@router.post("/refresh", response_model=TokenPair)
def refresh(body: RefreshRequest, session: Session = Depends(get_session)) -> TokenPair:
    settings = get_settings()
    now = datetime.now(timezone.utc)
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
        row.revoked_at = datetime.now(timezone.utc)
        session.commit()
    return Response(status_code=status.HTTP_204_NO_CONTENT)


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
