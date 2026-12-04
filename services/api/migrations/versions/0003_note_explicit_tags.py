"""notes: keep explicitly assigned tags next to the ones derived from the body

Revision ID: 0003_note_explicit_tags
Revises: 0002_refresh_tokens
Create Date: 2026-12-04
"""
from alembic import op

revision = "0003_note_explicit_tags"
down_revision = "0002_refresh_tokens"
branch_labels = None
depends_on = None

UPGRADE = """
alter table notes add column tags text[] not null default '{}';
"""

DOWNGRADE = """
alter table notes drop column if exists tags;
"""


def upgrade() -> None:
    op.execute(UPGRADE)


def downgrade() -> None:
    op.execute(DOWNGRADE)
