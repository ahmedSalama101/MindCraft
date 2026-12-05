"""Request and response bodies for auth, tokens and workspaces. Validation lives here."""
from __future__ import annotations

import re
import uuid
from datetime import datetime

from pydantic import BaseModel, Field, field_validator

EMAIL_RE = re.compile(r"^[^@\s]+@[^@\s]+\.[^@\s]+$")
KNOWN_SCOPES = ("read", "write", "admin")


def normalise_email(value: str) -> str:
    value = value.strip().lower()
    if len(value) > 254 or not EMAIL_RE.match(value):
        raise ValueError("Enter a valid email address")
    return value


class _EmailMixin(BaseModel):
    email: str

    @field_validator("email")
    @classmethod
    def _check_email(cls, value: str) -> str:
        return normalise_email(value)


class RegisterRequest(_EmailMixin):
    password: str = Field(min_length=10, max_length=1024)
    display_name: str | None = Field(default=None, max_length=120)
    workspace_name: str = Field(default="Personal", min_length=1, max_length=120)


class LoginRequest(_EmailMixin):
    password: str = Field(min_length=1, max_length=1024)


class ChangePasswordRequest(BaseModel):
    current_password: str = Field(min_length=1, max_length=1024)
    new_password: str = Field(min_length=10, max_length=1024)


class RefreshRequest(BaseModel):
    refresh_token: str = Field(min_length=10, max_length=200)


class TokenPair(BaseModel):
    access_token: str
    refresh_token: str
    token_type: str = "bearer"
    expires_in: int


class MembershipOut(BaseModel):
    id: uuid.UUID
    name: str
    role: str


class MeOut(BaseModel):
    id: uuid.UUID
    email: str
    display_name: str | None
    workspaces: list[MembershipOut]


class ApiTokenCreate(BaseModel):
    name: str = Field(min_length=1, max_length=80)
    scopes: list[str] = Field(default_factory=lambda: ["read"])
    expires_in_days: int | None = Field(default=None, ge=1, le=365)

    @field_validator("scopes")
    @classmethod
    def _check_scopes(cls, value: list[str]) -> list[str]:
        cleaned = sorted({scope.strip().lower() for scope in value if scope.strip()})
        if not cleaned:
            raise ValueError("A token needs at least one scope")
        unknown = [scope for scope in cleaned if scope not in KNOWN_SCOPES]
        if unknown:
            raise ValueError(f"Unknown scope: {', '.join(unknown)}")
        return cleaned


class ApiTokenCreated(BaseModel):
    id: uuid.UUID
    name: str
    scopes: list[str]
    token: str
    expires_at: datetime | None


class ApiTokenInfo(BaseModel):
    id: uuid.UUID
    name: str
    scopes: list[str]
    created_at: datetime
    last_used_at: datetime | None
    expires_at: datetime | None


class WorkspaceCreate(BaseModel):
    name: str = Field(min_length=1, max_length=120)


class WorkspacePatch(BaseModel):
    name: str | None = Field(default=None, min_length=1, max_length=120)
    settings: dict | None = None


class MemberAdd(BaseModel):
    email: str
    role: str = Field(default="editor", pattern="^(owner|editor|viewer)$")

    @field_validator("email")
    @classmethod
    def _check_email(cls, value: str) -> str:
        return normalise_email(value)


class MemberPatch(BaseModel):
    role: str = Field(pattern="^(owner|editor|viewer)$")


class MemberOut(BaseModel):
    user_id: uuid.UUID
    email: str
    display_name: str | None
    role: str
    created_at: datetime


class WorkspaceOut(BaseModel):
    id: uuid.UUID
    name: str
    role: str
    settings: dict
    created_at: datetime


class WorkspaceDetail(WorkspaceOut):
    counts: dict[str, int]
