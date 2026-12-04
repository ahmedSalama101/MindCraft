"""refresh tokens: rotate on use, store only the hash

Revision ID: 0002_refresh_tokens
Revises: 0001_initial
Create Date: 2026-12-04
"""
from alembic import op

revision = "0002_refresh_tokens"
down_revision = "0001_initial"
branch_labels = None
depends_on = None

UPGRADE = """
create table refresh_tokens (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references users(id) on delete cascade,
  token_hash char(64) unique not null,
  created_at timestamptz not null default now(),
  expires_at timestamptz not null,
  revoked_at timestamptz,
  replaced_by_hash char(64)
);
create index refresh_tokens_user on refresh_tokens (user_id, expires_at desc);
"""

DOWNGRADE = """
drop table if exists refresh_tokens;
"""


def upgrade() -> None:
    op.execute(UPGRADE)


def downgrade() -> None:
    op.execute(DOWNGRADE)
