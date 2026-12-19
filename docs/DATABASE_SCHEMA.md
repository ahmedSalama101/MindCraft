# MindCraft Data Model

Status: draft v0.3 (2026-12-11). Section 1 is the browser schema and **[EXISTS]**. The Postgres schema in the rest of this file is written as nine Alembic migrations (`services/api/migrations/versions/0001`-`0009`) and applied by the API tests, by the compose job in CI, and by the deployed service, whose health endpoint reports the migration it has applied. **[PLANNED]** marks what no migration creates: the pgvector image is in use, but there is no `vector` column and no extension created yet.

Rules applied throughout:
- Every table has `id uuid primary key default gen_random_uuid()`.
- Every workspace-owned table carries `workspace_id` and a foreign key with `on delete cascade`.
- Timestamps are `timestamptz`, always UTC, set by the database default.
- Soft delete via `deleted_at` on user-visible content (notes, attachments, memories, entities).
- Optimistic concurrency with `revision int not null default 1` on notes and memories.
- Nothing is stored that the user cannot export.

## 1. Browser schema that exists today

**[EXISTS]** in the shipped PWA:

| Store | Key | Shape |
| --- | --- | --- |
| IndexedDB | `mindcraft` / `docs`, key `workspace` | `{ notes: Note[], folders: string[] }`, `Note = { id, title, folder, content, created, updated }` |
| IndexedDB | `mindcraft` / `docs`, key `ai` | `{ provider, model, apiKey, baseUrl }`, device only |
| IndexedDB | `mindcraft` / `settings`, key `prefs` | the device's preferences, one record: `{ schemaVersion: 8, rev, theme, accentHue, uiFontSize, editorFontSize, lineWidth, mono, hotkeys, editor: { mode, spellcheck, toolbar, findMatchCase, findWholeWord, backlinks, outline }, features: { graphLabels, suggestions } }`, plus the fields later schema versions added (fonts, editor and UI scales, per-feature switches); the record is validated on every read and a field it does not know is not trusted`. `accentHue` is stored to a tenth of a degree, because the shipped accent sits on 227.3. Older records are migrated on load and written back: a version 1 `accentHue` of 265, a placeholder nothing ever painted, becomes the current default, and a version 1 or 2 record still holding the old default of 70 moves to 227.3 (ADR-0025 - a deliberately chosen 70 cannot be told apart from that default and moves with it). Validated on every read; a record that fails validation opens the app on the defaults and says so rather than blocking the open |
| IndexedDB | `mindcraft` / `semantic`, key `[space, id]`, index `space` | the per-space semantic index: one meta record (`id: ""`) naming the provider, model, generation and approval, and one row per note holding its int8 chunks (`lib/semantic-store.ts`). Nothing is written until the person turns semantic search on for that space |
| IndexedDB | `mindcraft` / `docs`, keys `spaces` and `workspace:<spaceId>` | the list of notebooks and one notebook each, in the shape the single notebook always had (`lib/spaces.ts`, ADR-0024). The pre-spaces key `workspace` is read once by the migration and never written again |
| sessionStorage | `mindcraft:ai:v1` | the same config when "remember" is off, this session only |
| localStorage | `mindcraft:prefs` | the paint-critical preferences mirrored for the first frame: `{ theme, resolvedTheme, accentHue, accent, onAccent, accentInk, uiFontSize, editorFontSize, lineWidth }` (the three accent values are hex colours derived from the hue and the resolved theme; a mirror without them paints the default accent for one frame). Rewritten from the `prefs` record on every load, so it is never the only home of a value |
| localStorage | `mindcraft:theme` | the theme key older builds wrote; read only when there is no mirror yet |
| localStorage | `mindcraft:v1`, `mdcraft:v1` | the pre-0.8.0 notebook. Read once, copied into IndexedDB, verified, then removed |
| IndexedDB | `mindcraft-files` / `files` | `{ id, name, type, size, blob }` |

The database is at version 3. The upgrade to 3 only adds the `semantic` store and its `space` index: nothing already stored is touched, so a device that upgrades keeps its notes and gains an empty semantic index. Version 2 had added the `settings` store the same way, and spaces add no store at all, because a space is a key inside `docs` (`lib/store.ts`, `lib/spaces.ts`). Preferences are written through one transaction with `rev` bumped, so two tabs changing different preferences both land; a whole-record write compares `rev` first and refuses with a conflict instead of overwriting (`lib/settings.ts`). ADR-0012 amendment 1 is the decision behind the separate store.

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

create table refresh_tokens (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references users(id) on delete cascade,
  token_hash text not null unique,
  expires_at timestamptz not null,
  revoked_at timestamptz,
  created_at timestamptz not null default now()
);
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
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references workspaces(id) on delete cascade,
  from_name text not null,
  to_name text not null,
  created_at timestamptz not null default now()
);

create table collections (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references workspaces(id) on delete cascade,
  name text not null,
  parent_id uuid references collections(id) on delete cascade,
  created_at timestamptz not null default now(),
  deleted_at timestamptz
);

create table note_collections (
  note_id uuid not null references notes(id) on delete cascade,
  collection_id uuid not null references collections(id) on delete cascade,
  primary key (note_id, collection_id)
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
  sha256 text not null,
  storage_key text not null,
  created_at timestamptz not null default now(),
  deleted_at timestamptz
);
create index attachments_ws on attachments (workspace_id, created_at desc);

create table orphaned_files (
  id uuid primary key default gen_random_uuid(),
  storage_key text not null,
  byte_size bigint not null,
  sha256 text,
  created_at timestamptz not null default now()
);
```

## 4.1 Saved searches [EXISTS]

```sql
create table saved_searches (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references workspaces(id) on delete cascade,
  user_id uuid not null references users(id) on delete cascade,
  name text not null,
  query text not null,
  created_at timestamptz not null default now()
);
```

## 4.2 Sync change log [EXISTS]

One row per note mutation, and the cursor a client catches up from (ADR-0030). `id` is the cursor:
a device sends the highest id it has applied and receives the rows above it. `client_id` and
`base_revision` are the replay key, so a delta whose answer was lost is answered again instead of
applied twice.

```sql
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
```

Migration `0009_note_changes` also gives every note that already exists one row, so a device that has
never synced receives the whole corpus through the same path as a change rather than a separate
first-sync code path.

## 5. Retrieval [PLANNED]

**One part of this section exists:** `chunks` and `embeddings`, created by migration `0010_retrieval` along with the pgvector extension and an HNSW index. They are described in section 5.1. The tables below that are still planned.

## 5.1 Chunks and embeddings [EXISTS]

```sql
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

create table embeddings (
  chunk_id uuid primary key references chunks(id) on delete cascade,
  workspace_id uuid not null references workspaces(id) on delete cascade,
  model text not null,
  dimensions int not null,
  generation text not null,
  embedding vector(1536) not null,
  created_at timestamptz not null default now()
);
create index embeddings_vec on embeddings using hnsw (embedding vector_cosine_ops);
```

`generation` names the model that produced a vector, so a re-embed rolls out without mixing two models in one index. The dimension is fixed at 1536 because both providers the app offers can produce it; a different dimension later is a new generation and its own migration.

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

## 6. Memory [PLANNED]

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

## 7. Graph [PLANNED]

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

## 8. Intelligence, work and platform [PLANNED]

Everything in this section except `audit_logs` is planned. `audit_logs` is created by migration `0001_initial` and is what `services/api/docs/AUDIT.md` describes; it is kept here because it belongs with the other platform tables.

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
  ip inet,
  created_at timestamptz not null default now()
);
create index audit_ws_time on audit_logs (workspace_id, created_at desc);
```

## 9. Migrations, seeds, backup

- Migrations: Alembic, one revision per change, forward-only in production, every revision tested against an empty database and against the previous revision's data.
- Seeds: a `seed` script creates one user, one workspace and three notes for development only, never on start in production.
- Backup: `pg_dump --format=custom` plus the attachment storage directory. Restore is documented and tested in DEPLOYMENT.md.
- Retention: soft-deleted rows purge after 30 days by a scheduled job; audit logs keep 180 days.

## 10. Deliberate omissions

No `blocks` table in Phase 1: notes are Markdown, and a block model without a block editor would be unused. `collections` and `note_collections` shipped after this section was written; they group notes beside `notes.folder` and are described in section 4. No `automations` tables until the automation engine exists. Each is added with its feature, not ahead of it.
