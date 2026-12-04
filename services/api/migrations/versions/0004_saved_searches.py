"""saved searches: a named query per user per workspace

Revision ID: 0004_saved_searches
Revises: 0003_note_explicit_tags
Create Date: 2026-12-04
"""
from alembic import op

revision = "0004_saved_searches"
down_revision = "0003_note_explicit_tags"
branch_labels = None
depends_on = None

UPGRADE = """
create table saved_searches (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references workspaces(id) on delete cascade,
  user_id uuid not null references users(id) on delete cascade,
  name text not null,
  query text not null,
  created_at timestamptz not null default now()
);
create unique index saved_searches_name on saved_searches (workspace_id, user_id, lower(name));
"""

DOWNGRADE = """
drop table if exists saved_searches;
"""


def upgrade() -> None:
    op.execute(UPGRADE)


def downgrade() -> None:
    op.execute(DOWNGRADE)
