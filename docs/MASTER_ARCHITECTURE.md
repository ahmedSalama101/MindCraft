# MindCraft Master Architecture

Status: v1.0, written for mission MC-ARCH-001 (2026-12-11).
Audited commit: `183216f1ac587bfe96bb012041cce17668821b20` ("graph: the dots go back to the size he already had", 2026-12-11 08:52 +0200). `main` pointed at this commit when the audit started and when it finished; anything merged after this SHA is not covered.
Companions: `MASTER_PRODUCT_SPEC.md`, `ARCHITECTURE_GAP_ANALYSIS.md` (the evidence behind every verdict), `DEVELOPMENT_ROADMAP.md`, and the domain documents `AGENT_ARCHITECTURE.md`, `AGENT_GOVERNANCE.md`, `MEMORY_SYSTEM.md`, `KNOWLEDGE_GRAPH.md`, `RETRIEVAL_DESIGN.md`, `MCP_INTEGRATION.md`, `A2A_INTEGRATION.md`.

## How to read a verdict

| Label | Meaning |
| --- | --- |
| **EXISTS** | Implemented on the audited commit, with a file or a test named as proof. |
| **PARTIAL** | Implemented for part of its surface; the gap is named. |
| **BACKEND ONLY** | Server code and tests exist and pass in CI; nothing in the app calls it. |
| **PLANNED** | Written down, no implementation. |
| **MISSING** | Neither implemented nor written down. |
| **UNVERIFIED** | Could not be checked from the repository alone; treated as absent until someone checks. |

Authority order when documents disagree: running code, then the test that pins it, then an accepted ADR, then prose. Several prose documents currently lose to the code; `ARCHITECTURE_GAP_ANALYSIS.md` section 11 lists each case.

## 1. The system today, in one page

Two systems share one repository and do not talk to each other.

1. **The app** (`app/`, `components/`, `lib/`): a Next.js 16.5 static export, React 19.3.1, TypeScript 5.9.3, Tailwind 3.4.19, CodeMirror 6. It holds every note in IndexedDB on the device, runs offline behind a service worker (`public/sw.js`), and calls model providers directly from the browser with a key the user supplies. 211 files and about 34,000 lines under `lib/`, 35 components, 109 unit test files with roughly 1,249 test blocks, and 47 Playwright specs.
2. **The API** (`services/api`): FastAPI 0.115.6, SQLAlchemy 2.0.58, Alembic, Postgres. 16 tables across 8 migrations, 11 routers under `/api/v1`, 37 test files, deployed on Render and exercised by CI against a real Postgres and a real Compose stack. No line of the app calls it. **BACKEND ONLY.**

There is no sync, no account in the app, no server-side retrieval, no memory store, no agent runtime, and no MCP or A2A surface. Those are the subject of this document.

## 2. Target architecture

A **local-first modular monolith with a hybrid operating mode**. One web app, one API process, one Postgres database. No microservices, no second datastore, no rewrite.

The shape is fixed by four decisions that already exist in the repository and are not reopened here: `docs/adr/0001-modular-monolith.md` (one deployable API, domain modules), `0003-postgres-pgvector.md` (Postgres is the store, pgvector the vector index), `0004-explicit-sync.md` (revision-checked sync, conflicts kept as copies, never a silent merge), and `0006-pwa-stands-alone.md` narrowed by `0007-connect-backend.md` (the app must keep working with no server).

### 2.1 Domains

Each domain owns its tables and exposes one service module. Cross-domain reads go through that module, never through SQL against its tables. The mission's thirteen target domains map onto thirteen build domains; the mapping is stated because two of the mission's domains have no separate storage and one is a runtime concern rather than a data domain.

| # | Build domain | Mission domains covered | Owns (tables) | State |
| --- | --- | --- | --- | --- |
| 1 | Identity | Security & Governance (identity half) | `users`, `refresh_tokens`, `api_tokens` | BACKEND ONLY |
| 2 | Workspaces | Security & Governance (tenancy half) | `workspaces`, `memberships` | BACKEND ONLY |
| 3 | Knowledge Core | Knowledge Core, Intelligent Editor (storage half) | `notes`, `collections`, `note_collections`, `note_changes` (the sync cursor) | EXISTS in the app (IndexedDB); BACKEND ONLY on the server |
| 4 | Organisation | Knowledge Core (tags, folders) | `tags`, `note_tags`, `tag_corrections`; folders live in the note body | EXISTS in the app; BACKEND ONLY on the server |
| 5 | Files | Knowledge Core (attachments) | `attachments`, `orphaned_files` | EXISTS in the app (IndexedDB `mindcraft-files`); BACKEND ONLY on the server, with a local-disk and an S3 adapter |
| 6 | Retrieval | Intelligence & Retrieval | `chunks`, `embeddings` (migration `0010_retrieval`) | EXISTS in the browser (word ranking plus optional embeddings); server side EXISTS for storage and fusion, PARTIAL until the owner's embedding key is set (ADR-0037: his own key) |
| 7 | Memory | Memory System | `memories`, `memory_versions`, `memory_sources` (**not migrated**) | PLANNED |
| 8 | Graph | Knowledge Graph | `links` (exists), `entities`, `relationships`, `mentions`, `evidence` (**not migrated**) | Link graph EXISTS in the app; concept graph PLANNED |
| 9 | Intelligence | Intelligent Editor (AI half), Bookmark & Recall, Project Intelligence | `conversations`, `messages`, `ai_runs` (**not migrated**) | AI features EXIST in the browser against the user's key; runs are recorded nowhere |
| 10 | Runtime | Multi-Agent Runtime, Mission Control | `agent_definitions`, `agent_runs`, `agent_steps`, `agent_checkpoints`, `approvals` (**not migrated**) | PLANNED |
| 11 | Interop | MCP Integration, A2A Interoperability | `mcp_clients`, `a2a_peers` (**not migrated**) | PLANNED |
| 12 | Jobs | Observability & Evaluation (execution half) | `jobs`, `job_attempts` (**not migrated**) | PLANNED |
| 13 | Platform | Observability & Evaluation (records half), Security & Governance (audit) | `audit_logs`, `saved_searches` | BACKEND ONLY |

Only rows 1 to 5, the link graph in 8, browser AI in 9, and 13 have code behind them. The rest of this document is about turning the lower rows on without breaking the upper ones.

### 2.2 Operating modes

Three modes, one codebase, one storage engine per mode, and one rule that outranks the others: **the app opens and writes with no network.**

| Mode | Data home | What works | State |
| --- | --- | --- | --- |
| Local only (default) | IndexedDB on the device | everything shipped today | EXISTS |
| Hybrid | IndexedDB is the working copy; the API holds the durable copy and the shared index | everything above, plus sync, server retrieval, memory, agents | PLANNED (ADR-0007 criteria 1 to 5) |
| Server-first | the API holds the notes; the app is a client | multi-device without a local store | PLANNED, not before hybrid is proven |

Hybrid is not a fourth storage model. It is the existing one plus an outbox: every local write already ends in a committed IndexedDB transaction (`lib/store.ts`, `lib/write-queue.ts`), and the outbox is a log of those writes waiting for the server to acknowledge them. Local reads never wait on the outbox. This is the only design that satisfies ADR-0006 and ADR-0007 at once.

### 2.3 Module map

```
app/                     Next.js App Router; app/page.tsx renders components/App.tsx
components/              surfaces: App (shell, 2,509 lines), Editor (1,721), Graph (678), AIPanel, Palette, ...
lib/                     domain logic, no React: notes, store, spaces, search, retrieval, semantic, graph,
                         backup, import-check, revisions, trash, rescue, write-queue, commands/, editor/
services/api/api/
  core/                  config, security (argon2 + JWT), deps (membership + scope), rate_limit, audit,
                         errors, http_security (CORS + headers), logging
  db/                    models (16 tables), base, session
  routers/               auth, tokens, workspaces, notes, tags, search, attachments, backup, audit,
                         collections, health  -> all under /api/v1
  services/              domain logic behind the routers (notes_sync, search, storage, backup, purge,
                         markup, filetypes)
  schemas/               Pydantic request and response bodies
  migrations/versions/   0001_initial .. 0008_tag_corrections
docs/                    this set, ADRs, contracts, corpora
e2e/                     47 Playwright specs against the built export
```

Rules that hold for every new module:

- A domain is a folder in `services/api/api/services/` plus its tables. A router is a transport adapter with no logic of its own.
- The app never imports from `services/`; it speaks to the API over HTTP, and only when a server is configured.
- A new table arrives as a migration whose downgrade leaves no tables behind. CI already asserts that (`.github/workflows/ci.yml`, job `api-postgres`).
- A new background job is a row plus a claim, not a thread. A worker process and Redis come only when a measured queue depth says so.

## 3. Domain contracts

Each contract is written as the shape on the wire, because that is the thing two teams can disagree about.

### 3.1 Note (the knowledge core)

Device shape (`lib/notes.ts`): `{ id, title, folder, content, created, updated, deletedAt?, favouritedAt?, importedFrom?, importedHash?, importedLength? }`.

Server shape (`services/api/api/db/models.py`, `Note`): `id uuid`, `workspace_id`, `title`, `body`, `folder`, `properties jsonb`, `pinned`, `revision int`, `deleted_at`, `created_at`, `updated_at`, plus tags through `note_tags` and links through `links`.

Contract rules, all already true on the server and not yet used by the app:

- The body is Markdown and stays the projection. The block model (`lib/blocks.ts`, `lexBlocks`) is derived on read; there is no second stored representation.
- Concurrency is the `revision` integer. A write carries `If-Match: <revision>`; a mismatch answers `409` with the current note in `details.current` (`services/api/api/routers/notes.py`). The app's own conflict rule is the same one, written in ADR-0004: keep both copies.
- Delete is soft (`deleted_at`), restore is a route, and purge is a separate deliberate call that also removes attachment bytes.

### 3.2 Sync envelope (to be built)

One unit of sync is one note delta, never a whole notebook:

```
{ "note_id": uuid, "base_revision": int, "client_updated_at": epoch_ms,
  "op": "upsert" | "delete" | "restore", "title": string, "body": string,
  "folder": string, "properties": object, "tags": string[] }
```

Server answer per delta: `applied` (with the new revision), `conflict` (server copy returned; the client writes a conflict copy), or `rejected` (validation, with the field named). The outbox is ordered per note, unordered across notes, and idempotent on `note_id + base_revision`.

### 3.3 Memory record (to be built)

A memory is a statement with provenance, not an embedding: `{ id, workspace_id, kind, subject, statement, confidence, valid_from, valid_to, superseded_by, created_by, sources[] }` where each source is `{ note_id, quote, heading_path }`. An AI-created memory is not used for answers until someone accepts it, unless it came from an explicit user statement at high confidence. Lifecycle in `MEMORY_SYSTEM.md`.

### 3.4 Retrieval result

`{ notes: [{ note_id, title, score, passages: [{ text, heading_path, start, end }] }], mode: "fts" | "vector" | "hybrid", partial: bool }`. `partial: true` is how the answer layer knows some notes were never indexed, and it must be shown rather than swallowed. The browser implements the ranking half of this shape (`lib/retrieval.ts`, `lib/answer.ts`); the server implements `mode=fts` only (`services/api/api/routers/search.py` answers `400` for hybrid today).

### 3.5 Agent task envelope (to be built)

`{ task_id, agent, goal, inputs, scope, budget: {steps, tokens, wall_clock_s, tool_calls}, approval: "none" | "policy" | "user", checkpoint_id }`. Every step appends its row before its effect, so a crash resumes at the last checkpoint instead of replaying side effects. Details in `AGENT_ARCHITECTURE.md`; the permission half is `AGENT_GOVERNANCE.md`.

## 4. Data flows

### 4.1 A local write (EXISTS)

```
Editor -> command layer (lib/commands) -> write queue -> IndexedDB transaction (committed) -> save state
                                     \-> revision snapshot (lib/revisions.ts)  \-> semantic index marked stale
```

The write is real when the transaction commits. `lib/store.ts` refuses every writer while the store is unreadable or being purged, which is what stops a storage hiccup from becoming lost notes.

### 4.2 Ask your notes (EXISTS, local)

```
question -> parse -> rank passages (lib/retrieval.ts, RRF k=60) -> budget to 6 notes / 6,000 chars
        -> provider call from the device -> answer + source rows (title, heading path, quote, chars)
```

### 4.3 Target: hybrid retrieval (PLANNED)

```
question -> query understanding -> [ Postgres FTS | pgvector over chunks | graph expansion ]
        -> reciprocal rank fusion -> rerank (optional) -> assembly with heading paths -> answer with [n] citations
```

The server half does not exist: no `chunks` table, no `embeddings` table, no `vector` column, and no migration creates the pgvector extension even though the Docker image carries it.

### 4.4 Target: an agent run (PLANNED)

```
user goal -> Orion plans -> step -> tool call checked against the server-side scope -> effect or refusal
                        -> step row + audit row -> checkpoint -> next step
                        -> destructive or external action -> approval row -> waits for the person
```

## 5. Deployment

| Piece | Where | State |
| --- | --- | --- |
| App | Vercel (production, `mindcraft-topaz.vercel.app`), GitHub Pages under `/MindCraft/` as a second test host | EXISTS |
| API | Render, free tier, Frankfurt, auto-deploy from `main` | EXISTS (deployed, unused by the app) |
| Database | Neon Postgres, Frankfurt | EXISTS |
| Attachment bytes | Local disk by default; `STORAGE_BACKEND=s3` for a host without a persistent disk | EXISTS |
| Model providers | Called from the device with the user's key; allowlist in `lib/allowed-hosts.json` | EXISTS |

One production app and one preview app on two origins means two separate IndexedDB stores. That is a support hazard, not an architecture choice: notes do not cross between them except by backup file.

## 6. Constraints this architecture must keep

From the mission and from the existing ADRs, unchanged: Next.js, React, TypeScript and the PWA; CodeMirror 6; IndexedDB and offline; FastAPI and PostgreSQL; the graph and its verified visual behaviour; import/export compatibility (backup version 4); existing security controls and migrations; local-only operation; Apache-2.0.

Two more that the code already enforces and that must survive contact with agents and MCP: the model never holds authority (a tool call is checked against a server-side grant, not against what a prompt says), and no write path may replace notes the app failed to read.

## 7. Decisions this document does not make

Each needs its own ADR, in this order, before the phase that depends on it:

| # | Decision | Blocks |
| --- | --- | --- |
| ADR-0030 | Sync transport and ordering: per-note delta log on the server, outbox on the client, conflict copies | Phase 1 |
| ADR-0037 | Chunking and embedding ownership: the owner's own key now, revisited when the project takes money or a second workspace needs embeddings | Phase 1, Phase 3 |
| ADR-0032 | Agent runtime: LangGraph as proposed, or a hand-rolled step machine with the same checkpoint table | Phase 4 |
| ADR-0033 | Tool authorisation model: fine-grained scopes (`notes:read`, `memory:write`, ...) replacing the current `read`/`write`/`admin` ladder | Phase 4, MCP |
| ADR-0034 | Job execution: in-process claim loop or a worker process, with the threshold that forces the change | Phase 3 |
| ADR-0035 | A2A trust: which peers, and what an inbound task may do without a person in the loop | Phase 6 |

LangGraph, MCP and A2A are the mission's named targets. They are treated here as **proposed** runtimes with a stated fallback, not as settled dependencies: none of them appears in `package.json` or `requirements.txt`, and a runtime chosen before the checkpoint table exists is a guess.
