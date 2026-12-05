# MindCraft System Architecture

Status: draft v0.2 (2026-12-05). Companion to PRD.md, DATABASE_SCHEMA.md, API_REFERENCE.md. **[EXISTS]**, **[BACKEND ONLY]** and **[PLANNED]** mark what is real today.

Where each piece stands:

| Piece | State |
| --- | --- |
| Static PWA on GitHub Pages, offline after first load | [EXISTS] |
| Notes, folders, links, tags, search, graph, backup, AI chat | [EXISTS] in the PWA |
| Unit tests, XSS corpus, lint, dependency audit | [EXISTS] in CI |
| FastAPI service, Postgres schema, migrations, auth, notes, tags, search, export/import, attachments | [BACKEND ONLY] - tested in CI, called by nothing in the app |
| The PWA using the API: accounts, sync, server retrieval | [PLANNED] - ADR-0007; Vercel for the frontend, Neon for Postgres |
| Embeddings, memory, agents, MCP | [PLANNED] |
| Notes in IndexedDB instead of localStorage | In review (PR #3) |

## 1. Today: a static local-first app

```
phone browser
  +-- Next.js static export (app/, components/, lib/)          [EXISTS]
        +-- IndexedDB     mindcraft/docs/workspace  notes and folders, trashed notes included
        +-- IndexedDB     mindcraft/docs/revisions:<note id>  one note's version history
        +-- IndexedDB     mindcraft/docs/ai         provider + key (never leaves the device)
        +-- IndexedDB     mindcraft-files           attachment bytes
        +-- localStorage  mindcraft:theme           light or dark, read before the first paint
        +-- sessionStorage mindcraft:ai:v1          a key kept for this session only
        +-- service worker public/sw.js    offline app shell
        +-- direct HTTPS to the model provider the user chose
GitHub Pages serves out/ from the gh-pages branch. No backend.   [EXISTS]
```

How a save works today, because it decides what the app can and cannot promise:

- One record, `workspace`, holds every note and folder. An ordinary edit rewrites that whole record after a 250 ms debounce (`components/App.tsx`, `lib/store.ts`). The write is atomic, but it carries the tab's own in-memory copy of everything, so two tabs editing at once is last-write-wins: the second save replaces the first and neither tab is told.
- Version history sits beside it, one record per note at `revisions:<note id>`, capped at the newest 20 snapshots. A snapshot is taken when an editing session starts, not on every keystroke (`lib/revisions.ts`).
- Deleting a note stamps `deletedAt` and keeps the row and its content. Restoring clears the stamp, renaming the note first if a live note took the title. Emptying the trash is the only path that removes note rows short of erasing all data on the device, and it asks twice (`lib/trash.ts`).
- The one write that checks before it overwrites is an AI-applied edit: it compares the note's `updated` stamp and its content inside the same transaction that writes, and refuses with a conflict rather than replacing text that changed while the model was working (`lib/assist.ts`, `editIfUnchanged`).

Consequences, deliberate:
- There is no server to trust, breach or pay for. The app works offline after first load.
- Search, tags, links, graph and backup all run in the browser over the whole note set.
- AI calls go from the device to the provider with the user's own key. No proxy.

Limits that motivate the next phase:
- Browser storage is per device and can be cleared by the OS. The backup file is the only durable copy.
- No server-side retrieval, embeddings or memory, so AI sees only the notes the user selects.
- No multi-device sync.

## 2. Target: modular monolith with an optional server

```
apps/web            static PWA, unchanged behaviour without a server     [EXISTS]
services/api        FastAPI application, domain modules                 [PLANNED]
  api/core          config, auth, errors, logging, health
  api/domain        notes, workspaces, tags, links, search, memory,
                    entities, relationships, tasks, attachments
  api/ai            provider abstraction, embeddings, extraction, retrieval
  api/workers       ingestion and embedding jobs
infrastructure/
  docker            Dockerfile for api, compose with postgres+pgvector  [PLANNED]
docs/               product, architecture, ADRs, contracts
```

One deployable API process plus one database. Background work runs as in-process jobs with a durable table first; a separate worker process and Redis only when job volume justifies it. No microservices in Phase 1.

Domain boundaries (each owns its tables, exposes an internal service module, no cross-domain SQL):
1. Identity: users, sessions, API tokens.
2. Workspaces: workspace, membership, per-workspace settings.
3. Knowledge: notes, blocks, folders, tags, note_tags, links, properties, collections.
4. Files: attachments, storage adapters (local disk, S3-compatible).
5. Retrieval: chunks, embeddings, search index, saved searches.
6. Memory: memories, memory_versions, memory_sources.
7. Graph: entities, relationships, mentions, evidence.
8. Intelligence: conversations, messages, ai_runs (provenance), extractions.
9. Work: tasks, projects, goals, events.
10. Platform: automations, runs, audit_logs, integrations, agents.

Rule: a domain may read another domain only through its service function. This keeps a future split possible without a rewrite.

## 3. How the PWA and the API relate

Three modes, one codebase:
1. Local only (default, today): all data in the browser. No network calls except the model provider. **[EXISTS]**
2. Local plus optional server: the user enters a server URL and a token; the app uses the API for search, retrieval and AI when reachable, and keeps writing to local storage so it still works offline. **[PLANNED]**
3. Server-first: the API holds the data; the PWA becomes a client. **[PLANNED, later]**

The API is additive. If it is unreachable, every Phase 1 feature that existed before still works. A build that requires the server to open is a regression against constraint 2 in PRD.md.

Sync, when it comes, is explicit: last-write-wins per note with a revision counter and a conflict copy on divergence, not silent merge. Recorded as ADR-0004.

## 4. Request path (target)

```
PWA --HTTPS--> API (FastAPI)
                 +-- auth dependency: JWT or API token -> user, workspace
                 +-- domain service (validation, business rules)
                 +-- SQLAlchemy 2.0 session -> Postgres 16
                 +-- ai service -> provider adapter -> model HTTP API
```

- Every request carries a workspace scope. Queries always filter by workspace_id; the ORM session is created per request and rolled back on error.
- Write endpoints take an `Idempotency-Key` header and record it, so a phone retry does not duplicate a note.
- Long work (ingestion, embedding) returns 202 with a job id; the client polls the job endpoint.

## 5. AI architecture

Provider abstraction with three interfaces: `chat`, `embed`, `rerank`. Each adapter declares capabilities, model names, token limits and cost hints. Nothing above the adapter imports a vendor SDK. See AI_PIPELINE.md.

Provenance is stored, not inferred: every AI run row keeps provider, model, prompt hash, input note ids, output text, timestamp and whether a human accepted it. Memory and entity rows keep source ids and confidence. See MEMORY_SYSTEM.md and KNOWLEDGE_GRAPH.md.

## 6. Storage

- Notes and metadata: Postgres. Markdown stays the canonical note body.
- Attachment bytes: filesystem or S3-compatible adapter behind one interface; the database stores metadata and a content hash.
- Vectors: pgvector in the same Postgres instance in Phase 1. Qdrant only if scale proves it necessary.
- Backups: `pg_dump` plus the attachment directory; the PWA's JSON export stays as the user-facing portable format.

## 7. Security boundaries

Browser: strict CSP, sanitized Markdown, sanitized imports, no remote images by default. **[EXISTS]**
Server: token auth, per-workspace authorization on every query, input validation with Pydantic, upload type and size validation, rate limits, audit log for writes and AI access, secrets only from environment. See SECURITY_MODEL.md.

## 8. Deployment

- Now: static build to GitHub Pages. **[EXISTS]**
- Phase 1: `docker compose up` brings up api plus postgres, runs migrations on start, exposes a health endpoint. Documented in DEPLOYMENT.md. **[PLANNED]**
- The API image is the same for local and server use; configuration is environment only.

## 9. Decisions recorded

ADR-0001 modular monolith, not microservices.
ADR-0002 license (open, decision pending).
ADR-0003 Postgres plus pgvector for Phase 1 retrieval.
ADR-0004 explicit sync, no silent merge.
ADR-0005 FastAPI and SQLAlchemy for the API layer.
ADR-0006 the static PWA never requires the server.
