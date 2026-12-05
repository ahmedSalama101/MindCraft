"""tag corrections: renames and deletions that survive re-derivation from the body

Revision ID: 0008_tag_corrections
Revises: 0007_orphaned_files
Create Date: 2026-12-05
"""
from alembic import op

revision = "0008_tag_corrections"
down_revision = "0007_orphaned_files"
branch_labels = None
depends_on = None

UPGRADE = """
create table tag_corrections (
    workspace_id uuid not null references workspaces (id) on delete cascade,
    old_name text not null,
    new_name text,
    created_at timestamptz not null default now(),
    primary key (workspace_id, old_name)
);
"""

DOWNGRADE = """
drop table if exists tag_corrections;
"""


def upgrade() -> None:
    op.execute(UPGRADE)


def downgrade() -> None:
    op.execute(DOWNGRADE)
