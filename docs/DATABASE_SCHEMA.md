# MindCraft Data Model

Status: draft v0.2 (2026-12-05). Phase 1 schema, Postgres 16 with pgvector. **[EXISTS]** marks what migrations 0001 to 0008 create today; an unmarked table or column is still the target. Section 1 is the browser schema, which exists.

Rules applied throughout:
- Every table has `id uuid primary key default gen_random_uuid()`, except the join and ledger tables (`memberships`, `note_tags`, `note_collections`, `tag_corrections`, `orphaned_files`), which carry a natural composite primary key.
- Every workspace-owned table carries `workspace_id` and a foreign key with `on delete cascade`.
- Timestamps are `timestamptz`, always UTC, set by the database default.
- Soft delete via `deleted_at` on user-visible content (notes, attachments, memories, entities).
- Optimistic concurrency with `revision int not null default 1` on notes and memories.
- Nothing is stored that the user cannot export.

What migrations 0001 to 0008 create today: `users`, `workspaces`, `memberships`, `api_tokens`, `refresh_tokens`, `notes`, `tags`, `note_tags`, `tag_corrections`, `links`, `collections`, `note_collections`, `attachments`, `orphaned_files`, `saved_searches`, `audit_logs`. Everything in sections 5 to 8 is the target.

## 1. Browser schema that exists today

**[EXISTS]** in the shipped PWA:

| Store | Key | Shape |
| --- | --- | --- |
| IndexedDB | `mindcraft` / `docs`, key `workspace` | `{ notes: Note[], folders: string[] }`, `Note = { id, title, folder, content, created, updated }` |
| IndexedDB | `mindcraft` / `docs`, key `ai` | `{ provider, model, apiKey, baseUrl }`, device only |
| sessionStorage | `mindcraft:ai:v1` | the same config when "remember" is off, this session only |
| localStorage | `mindcraft:theme` | `light` or `dark`, read before the first paint |
| localStorage | `mindcraft:v1`, `mdcraft:v1` | the pre-0.8.0 notebook. Read once, copied into IndexedDB, verified, then removed |
| IndexedDB | `mindcraft-files` / `files` | `{ id, name, type, size, blob }` |

The server schema below is a superset. Migration from browser to server is an import, not a conversion in place: the JSON backup is read by the API importer, which maps notes and folders onto the tables here.

## 2. Entity relationship diagram

```mermaid
erDiagram
  users ||--o{ memberships : has
  workspaces ||--o{ memberships : has
  workspaces ||--o{ notes : owns
  workspaces ||--o{ tags : owns
  workspaces ||--o{ attachments : owns
  workspaces ||--o{ memories : owns
  workspaces ||--o{ entities : owns
  workspaces ||--o{ tasks : owns
  workspaces ||--o{ conversations : owns
  notes ||--o{ note_tags : tagged
  tags ||--o{ note_tags : tagged
  notes ||--o{ links : source
  notes ||--o{ chunks : split_into
  notes ||--o{ attachments : carries
  chunks ||--o{ embeddings : embedded
  notes ||--o{ memories : yields
  memories ||--o{ memory_versions : versioned
  memories ||--o{ memory_sources : cites
  notes ||--o{ memory_sources : cited_by
  entities ||--o{ mentions : mentioned
  notes ||--o{ mentions : mentions
  entities ||--o{ relationships : from_entity
  entities ||--o{ relationships : to_entity
  relationships ||--o{ evidence : supported_by
  conversations ||--o{ messages : contains
  messages ||--o{ ai_runs : produced
  notes ||--o{ tasks : contains
  users ||--o{ audit_logs : acts
```

## 3. Identity and tenancy

```sql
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
  role text not null check (role in ('owner','editor','viewer')),
  created_at timestamptz not null default now(),
  primary key (workspace_id, user_id)
);

create table api_tokens (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references users(id) on delete cascade,
  name text not null,
  token_hash text not null unique,
  scopes jsonb not null default '[]'::jsonb,
  created_at timestamptz not null default now(),
  last_used_at timestamptz,
  expires_at timestamptz
);
```

create table refresh_tokens (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references users(id) on delete cascade,
  token_hash varchar(64) not null unique,
  created_at timestamptz not null default now(),
  expires_at timestamptz not null,
  revoked_at timestamptz,
  replaced_by_hash varchar(64)
);
create index refresh_tokens_user on refresh_tokens (user_id, expires_at);
```

## 4. Knowledge

```sql
create table notes (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references workspaces(id) on delete cascade,
  title text not null,
  body text not null default '',
  folder text not null default '',
  properties jsonb not null default '{}'::jsonb,
  tags text[] not null default '{}',
  external_id text,
  pinned boolean not null default false,
  revision int not null default 1,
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
  unique (workspace_id, name)
);

create table note_tags (
  note_id uuid not null references notes(id) on delete cascade,
  tag_id uuid not null references tags(id) on delete cascade,
  primary key (note_id, tag_id)
);

create table tag_corrections (
  workspace_id uuid not null references workspaces(id) on delete cascade,
  old_name text not null,
  new_name text,
  created_at timestamptz not null default now(),
  primary key (workspace_id, old_name),
  constraint tag_corrections_ws_old_key unique (workspace_id, old_name)
);

create table collections (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references workspaces(id) on delete cascade,
  parent_id uuid references collections(id) on delete cascade,
  name text not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index collections_ws_parent on collections (workspace_id, parent_id);
create unique index collections_ws_parent_name on collections (workspace_id, coalesce(parent_id, '00000000-0000-0000-0000-000000000000'::uuid), lower(name));

create table note_collections (
  note_id uuid not null references notes(id) on delete cascade,
  collection_id uuid not null references collections(id) on delete cascade,
  added_at timestamptz not null default now(),
  primary key (note_id, collection_id)
);

create table saved_searches (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references workspaces(id) on delete cascade,
  user_id uuid not null references users(id) on delete cascade,
  name text not null,
  query text not null,
  created_at timestamptz not null default now()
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
  external_id text,
  created_at timestamptz not null default now(),
  deleted_at timestamptz
);
create index attachments_ws on attachments (workspace_id, created_at desc);

create table orphaned_files (
  storage_key text primary key,
  workspace_id uuid references workspaces(id) on delete set null,
  attempts int not null default 1,
  last_error text,
  first_seen_at timestamptz not null default now()
);
```

## 5. Retrieval

```sql
create table chunks (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references workspaces(id) on delete cascade,
  note_id uuid not null references notes(id) on delete cascade,
  ordinal int not null,
  text text not null,
  token_count int not null,
  heading_path text,
  created_at timestamptz not null default now(),
  unique (note_id, ordinal)
);

create table embeddings (
  chunk_id uuid primary key references chunks(id) on delete cascade,
  workspace_id uuid not null references workspaces(id) on delete cascade,
  model text not null,
  dims int not null,
  vector vector(768) not null,
  created_at timestamptz not null default now()
);
create index embeddings_vec on embeddings using hnsw (vector vector_cosine_ops);
```

## 6. Memory

```sql
create table memories (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references workspaces(id) on delete cascade,
  kind text not null check (kind in ('episodic','semantic','procedural','working','project','preference','temporal')),
  subject text not null,
  statement text not null,
  confidence numeric(3,2) not null default 0.50,
  importance smallint not null default 3 check (importance between 1 and 5),
  valid_from timestamptz,
  valid_to timestamptz,
  superseded_by uuid references memories(id) on delete set null,
  created_by text not null check (created_by in ('user','ai')),
  reviewed boolean not null default false,
  revision int not null default 1,
  created_at timestamptz not null default now(),
  deleted_at timestamptz
);
create index memories_ws_kind on memories (workspace_id, kind, created_at desc) where deleted_at is null;

create table memory_versions (
  id uuid primary key default gen_random_uuid(),
  memory_id uuid not null references memories(id) on delete cascade,
  revision int not null,
  statement text not null,
  confidence numeric(3,2) not null,
  changed_by text not null,
  changed_at timestamptz not null default now(),
  unique (memory_id, revision)
);

create table memory_sources (
  memory_id uuid not null references memories(id) on delete cascade,
  note_id uuid references notes(id) on delete cascade,
  message_id uuid,
  quote text,
  primary key (memory_id, note_id, message_id)
);
```

## 7. Graph

```sql
create table entities (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references workspaces(id) on delete cascade,
  type text not null check (type in ('person','organization','project','technology','concept','event','place','document')),
  name text not null,
  aliases text[] not null default '{}',
  profile jsonb not null default '{}'::jsonb,
  merged_into uuid references entities(id) on delete set null,
  created_at timestamptz not null default now(),
  deleted_at timestamptz,
  unique (workspace_id, type, name)
);

create table mentions (
  entity_id uuid not null references entities(id) on delete cascade,
  note_id uuid not null references notes(id) on delete cascade,
  start_offset int,
  end_offset int,
  confidence numeric(3,2) not null default 0.50,
  extracted_by text not null check (extracted_by in ('user','ai')),
  primary key (entity_id, note_id, start_offset)
);

create table relationships (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references workspaces(id) on delete cascade,
  from_entity uuid not null references entities(id) on delete cascade,
  to_entity uuid not null references entities(id) on delete cascade,
  type text not null,
  confidence numeric(3,2) not null default 0.50,
  valid_from timestamptz,
  valid_to timestamptz,
  extracted_by text not null check (extracted_by in ('user','ai')),
  created_at timestamptz not null default now()
);

create table evidence (
  id uuid primary key default gen_random_uuid(),
  relationship_id uuid not null references relationships(id) on delete cascade,
  note_id uuid not null references notes(id) on delete cascade,
  quote text not null
);
```

## 8. Intelligence, work and platform

```sql
create table conversations (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references workspaces(id) on delete cascade,
  title text,
  created_at timestamptz not null default now(),
  deleted_at timestamptz
);

create table messages (
  id uuid primary key default gen_random_uuid(),
  conversation_id uuid not null references conversations(id) on delete cascade,
  role text not null check (role in ('user','assistant','system','tool')),
  content text not null,
  created_at timestamptz not null default now()
);

create table ai_runs (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references workspaces(id) on delete cascade,
  purpose text not null,
  provider text not null,
  model text not null,
  prompt_hash text not null,
  input_note_ids uuid[] not null default '{}',
  output text,
  accepted boolean,
  latency_ms int,
  created_at timestamptz not null default now()
);

create table tasks (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references workspaces(id) on delete cascade,
  note_id uuid references notes(id) on delete cascade,
  title text not null,
  done boolean not null default false,
  due_at timestamptz,
  project_id uuid,
  created_at timestamptz not null default now()
);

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
```

## 9. Migrations, seeds, backup

- Migrations: Alembic, one revision per change, forward-only in production, every revision tested against an empty database and against the previous revision's data.
- Seeds: there is no seed script. `POST /api/v1/auth/register` creates one user and their workspace, and notes arrive through the API or a PWA import.
- Backup: `pg_dump --format=custom` plus the attachment storage directory. Restore is documented and tested in DEPLOYMENT.md.
- Retention: soft-deleted rows purge after 30 days by a scheduled job; audit logs keep 180 days.

## 10. Deliberate omissions

No `blocks` table in Phase 1: notes are Markdown, and a block model without a block editor would be unused. No `collections` table yet: saved searches cover the need until views exist. No `automations` tables until the automation engine exists. Each is added with its feature, not ahead of it.
