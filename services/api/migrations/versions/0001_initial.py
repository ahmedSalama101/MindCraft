"""initial core schema: users, workspaces, memberships, tokens, notes, tags, links, attachments, audit

Revision ID: 0001_initial
Revises:
Create Date: 2026-12-04
"""
from alembic import op

revision = "0001_initial"
down_revision = None
branch_labels = None
depends_on = None

UPGRADE = """
create extension if not exists citext;

create table users (
  id uuid primary key default gen_random_uuid(),
  email citext unique not null,
  password_hash text,
  display_name text,
  created_at timestamptz not null default now(),
  last_seen_at timestamptz
);

create table workspaces (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  owner_id uuid not null references users(id) on delete cascade,
  settings jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  deleted_at timestamptz
);

create table memberships (
  workspace_id uuid not null references workspaces(id) on delete cascade,
  user_id uuid not null references users(id) on delete cascade,
  role text not null default 'editor' check (role in ('owner','editor','viewer')),
  created_at timestamptz not null default now(),
  primary key (workspace_id, user_id)
);

create table api_tokens (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references users(id) on delete cascade,
  name text not null,
  token_hash text unique not null,
  scopes jsonb not null default '[]'::jsonb,
  created_at timestamptz not null default now(),
  last_used_at timestamptz,
  expires_at timestamptz
);

create table notes (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references workspaces(id) on delete cascade,
  title text not null,
  body text not null default '',
  folder text not null default '',
  properties jsonb not null default '{}'::jsonb,
  pinned boolean not null default false,
  revision integer not null default 1,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  deleted_at timestamptz
);
create index notes_ws_updated on notes (workspace_id, updated_at desc) where deleted_at is null;
create index notes_ws_folder on notes (workspace_id, folder) where deleted_at is null;
create index notes_fts on notes using gin (to_tsvector('simple', title || ' ' || body));

create table tags (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references workspaces(id) on delete cascade,
  name text not null,
  constraint tags_ws_name_key unique (workspace_id, name)
);

create table note_tags (
  note_id uuid not null references notes(id) on delete cascade,
  tag_id uuid not null references tags(id) on delete cascade,
  primary key (note_id, tag_id)
);

create table links (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references workspaces(id) on delete cascade,
  source_note_id uuid not null references notes(id) on delete cascade,
  target_title text not null,
  target_note_id uuid references notes(id) on delete set null,
  created_at timestamptz not null default now()
);
create index links_source on links (source_note_id);
create index links_target on links (workspace_id, target_title);

create table attachments (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references workspaces(id) on delete cascade,
  note_id uuid references notes(id) on delete set null,
  filename text not null,
  mime_type text not null,
  byte_size bigint not null,
  sha256 varchar(64) not null,
  storage_key text not null,
  created_at timestamptz not null default now(),
  deleted_at timestamptz
);
create index attachments_ws on attachments (workspace_id, created_at desc);

create table audit_logs (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid references workspaces(id) on delete cascade,
  actor_id uuid references users(id) on delete set null,
  action text not null,
  target_type text,
  target_id uuid,
  detail jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);
create index audit_ws_time on audit_logs (workspace_id, created_at desc);
"""

DOWNGRADE = """
drop table if exists audit_logs;
drop table if exists attachments;
drop table if exists links;
drop table if exists note_tags;
drop table if exists tags;
drop table if exists notes;
drop table if exists api_tokens;
drop table if exists memberships;
drop table if exists workspaces;
drop table if exists users;
"""


def upgrade() -> None:
    op.execute(UPGRADE)


def downgrade() -> None:
    op.execute(DOWNGRADE)
