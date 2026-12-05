"""collections: a real table alongside notes.folder, and the note membership table

Revision ID: 0006_collections
Revises: 0005_external_ids
Create Date: 2026-12-05
"""
from alembic import op

revision = "0006_collections"
down_revision = "0005_external_ids"
branch_labels = None
depends_on = None

UPGRADE = """
create table collections (
    id uuid primary key default gen_random_uuid(),
    workspace_id uuid not null references workspaces (id) on delete cascade,
    parent_id uuid references collections (id) on delete cascade,
    name text not null,
    created_at timestamptz not null default now(),
    updated_at timestamptz not null default now()
);
create index collections_ws_parent on collections (workspace_id, parent_id);
create unique index collections_ws_parent_name on collections (workspace_id, coalesce(parent_id, '00000000-0000-0000-0000-000000000000'::uuid), lower(name));
create table note_collections (
    note_id uuid not null references notes (id) on delete cascade,
    collection_id uuid not null references collections (id) on delete cascade,
    added_at timestamptz not null default now(),
    primary key (note_id, collection_id)
);
create index note_collections_collection on note_collections (collection_id);
"""

DOWNGRADE = """
drop index if exists note_collections_collection;
drop table if exists note_collections;
drop index if exists collections_ws_parent_name;
drop index if exists collections_ws_parent;
drop table if exists collections;
"""


def upgrade() -> None:
    op.execute(UPGRADE)


def downgrade() -> None:
    op.execute(DOWNGRADE)
