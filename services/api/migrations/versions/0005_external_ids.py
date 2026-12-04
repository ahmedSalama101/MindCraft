"""external ids: the note and attachment ids a PWA backup carries, so import is idempotent

Revision ID: 0005_external_ids
Revises: 0004_saved_searches
Create Date: 2026-12-05
"""
from alembic import op

revision = "0005_external_ids"
down_revision = "0004_saved_searches"
branch_labels = None
depends_on = None

UPGRADE = """
alter table notes add column external_id text;
create unique index notes_ws_external on notes (workspace_id, external_id) where external_id is not null;
alter table attachments add column external_id text;
create unique index attachments_ws_external on attachments (workspace_id, external_id) where external_id is not null;
"""

DOWNGRADE = """
drop index if exists attachments_ws_external;
alter table attachments drop column if exists external_id;
drop index if exists notes_ws_external;
alter table notes drop column if exists external_id;
"""


def upgrade() -> None:
    op.execute(UPGRADE)


def downgrade() -> None:
    op.execute(DOWNGRADE)
