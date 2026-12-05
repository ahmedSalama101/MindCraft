"""orphaned files: bytes whose rows are gone but whose delete failed, kept for a retry

Revision ID: 0007_orphaned_files
Revises: 0006_collections
Create Date: 2026-12-05
"""
from alembic import op

revision = "0007_orphaned_files"
down_revision = "0006_collections"
branch_labels = None
depends_on = None

UPGRADE = """
create table orphaned_files (
    storage_key text primary key,
    workspace_id uuid references workspaces (id) on delete set null,
    attempts integer not null default 1,
    last_error text,
    first_seen_at timestamptz not null default now()
);
"""

DOWNGRADE = """
drop table if exists orphaned_files;
"""


def upgrade() -> None:
    op.execute(UPGRADE)


def downgrade() -> None:
    op.execute(DOWNGRADE)
