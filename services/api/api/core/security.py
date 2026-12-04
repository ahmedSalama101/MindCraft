"""Password hashing and token signing. Pure functions, no database, so they are unit tested directly.

Passwords: argon2id. Tokens: HS256 JWT with short life, plus opaque refresh tokens that the
database stores hashed. Nothing here logs or returns a secret.
"""
from __future__ import annotations

import hashlib
import secrets
import uuid
from datetime import datetime, timedelta, timezone
from typing import Any

import jwt
from argon2 import PasswordHasher
from argon2.exceptions import VerifyMismatchError

from api.core.config import get_settings
from api.core.errors import AppError

_hasher = PasswordHasher()

ACCESS_TOKEN_TYPE = "access"
REFRESH_TOKEN_TYPE = "refresh"


class TokenError(AppError):
    status_code = 401
    code = "unauthorized"


def hash_password(password: str) -> str:
    if len(password) < 10:
        raise AppError("Password must be at least 10 characters", code="weak_password", status_code=422)
    return _hasher.hash(password)


def verify_password(password: str, password_hash: str | None) -> bool:
    if not password_hash:
        return False
    try:
        return _hasher.verify(password_hash, password)
    except VerifyMismatchError:
        return False
    except Exception:
        return False


def needs_rehash(password_hash: str) -> bool:
    try:
        return _hasher.check_needs_rehash(password_hash)
    except Exception:
        return False


def _secret() -> str:
    return get_settings().jwt_secret


def create_access_token(user_id: uuid.UUID, *, scopes: list[str] | None = None, ttl_minutes: int | None = None) -> str:
    settings = get_settings()
    now = datetime.now(timezone.utc)
    ttl = ttl_minutes if ttl_minutes is not None else settings.access_token_ttl_minutes
    payload = {
        "sub": str(user_id),
        "type": ACCESS_TOKEN_TYPE,
        "scopes": scopes or [],
        "iat": int(now.timestamp()),
        "exp": int((now + timedelta(minutes=ttl)).timestamp()),
        "jti": secrets.token_urlsafe(12),
    }
    return jwt.encode(payload, _secret(), algorithm="HS256")


def decode_token(token: str, *, expected_type: str = ACCESS_TOKEN_TYPE) -> dict[str, Any]:
    try:
        payload = jwt.decode(token, _secret(), algorithms=["HS256"], options={"require": ["exp", "sub", "type"]})
    except jwt.ExpiredSignatureError as exc:
        raise TokenError("Token has expired") from exc
    except jwt.InvalidTokenError as exc:
        raise TokenError("Token is not valid") from exc
    if payload.get("type") != expected_type:
        raise TokenError("Wrong token type")
    return payload


def new_refresh_token() -> tuple[str, str]:
    """Returns (plaintext, sha256 hash). Only the hash is stored."""
    plaintext = secrets.token_urlsafe(48)
    return plaintext, hash_refresh_token(plaintext)


def hash_refresh_token(plaintext: str) -> str:
    return hashlib.sha256(plaintext.encode("utf-8")).hexdigest()


def new_api_token() -> tuple[str, str]:
    """API tokens look like mc_<random>. Returns (plaintext, sha256 hash)."""
    plaintext = "mc_" + secrets.token_urlsafe(32)
    return plaintext, hashlib.sha256(plaintext.encode("utf-8")).hexdigest()
