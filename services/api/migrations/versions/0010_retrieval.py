"""chunks and embeddings: what hybrid search reads (ADR-0037 still open on who pays)

Revision ID: 0010_retrieval
Revises: 0009_note_changes
Create Date: 2026-12-11

Nothing here presumes a provider or a key. The tables record facts about vectors that exist: which
model made them, and which generation of the index they belong to. Whether the key belongs to the
operator or to the workspace is a deployment decision, and when it is the workspace's, that is one
more table and one more migration.

1536 is the one dimension both providers the app already offers can produce (Gemini's embedding model
takes an output dimension; OpenAI's large model is 1536), so fixing it here does not choose between
them. A different dimension later is a new generation, not an edit to this column.
"""
from alembic import op

revision = "0010_retrieval"
down_revision = "0009_note_changes"
branch_labels = None
depends_on = None

UPGRADE = """
create extension if not exists vector;

create table chunks (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references workspaces(id) on delete cascade,
  note_id uuid not null references notes(id) on delete cascade,
  ordinal int not null,
  text text not null,
  char_start int not null,
  char_end int not null,
  heading_path text[] not null default '{}',
  created_at timestamptz not null default now(),
  unique (note_id, ordinal)
);
create index chunks_ws on chunks (workspace_id);
create index chunks_note on chunks (note_id);

create table embeddings (
  chunk_id uuid primary key references chunks(id) on delete cascade,
  workspace_id uuid not null references workspaces(id) on delete cascade,
  model text not null,
  dimensions int not null,
  generation text not null,
  embedding vector(1536) not null,
  created_at timestamptz not null default now()
);
create index embeddings_ws_gen on embeddings (workspace_id, generation);
create index embeddings_vec on embeddings using hnsw (embedding vector_cosine_ops);
"""

DOWNGRADE = """
drop table if exists embeddings;
drop table if exists chunks;
"""


def upgrade() -> None:
    op.execute(UPGRADE)


def downgrade() -> None:
    op.execute(DOWNGRADE)
