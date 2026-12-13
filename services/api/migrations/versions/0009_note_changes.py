"""the change log sync reads: one row per note mutation, with a replay key

Revision ID: 0009_note_changes
Revises: 0008_tag_corrections
Create Date: 2026-12-11

ADR-0030 accepts a batch sync endpoint with a cursor. A cursor needs a monotonic sequence per
workspace, and the notes table has none: `updated_at` is a timestamp with ties and clock skew, and
`revision` restarts at 1 for every note. So every mutation writes a row here, and the client's
cursor is the last row id it has applied.

The existing notes get one row each, so a client that has never synced receives the whole corpus
through the same path as a change, instead of needing a separate first-sync code path.
"""
from alembic import op

revision = "0009_note_changes"
down_revision = "0008_tag_corrections"
branch_labels = None
depends_on = None

UPGRADE = """
create table note_changes (
  id bigserial primary key,
  workspace_id uuid not null references workspaces(id) on delete cascade,
  note_id uuid not null references notes(id) on delete cascade,
  op text not null check (op in ('upsert', 'delete', 'restore')),
  revision int not null,
  client_id text,
  base_revision int,
  actor_id uuid references users(id) on delete set null,
  created_at timestamptz not null default now()
);
create index note_changes_ws_id on note_changes (workspace_id, id);
create unique index note_changes_replay on note_changes (workspace_id, note_id, client_id, base_revision)
  where client_id is not null;

insert into note_changes (workspace_id, note_id, op, revision)
select workspace_id, id, case when deleted_at is null then 'upsert' else 'delete' end, revision
from notes;
"""

DOWNGRADE = """
drop table if exists note_changes;
"""


def upgrade() -> None:
    op.execute(UPGRADE)


def downgrade() -> None:
    op.execute(DOWNGRADE)
