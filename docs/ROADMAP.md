# Roadmap

> Superseded for planning by `DEVELOPMENT_ROADMAP.md` (2026-12-11). This file is kept as the record of the Phase 1 plan and of what actually landed.

Status: draft v0.1 (2026-12-04). Phases follow the master prompt. Each phase ends with a report of what is implemented, tested and still open.

## Phase 0: discovery and architecture (this commit)

- Repository inspection: done, see README "What exists" and PRD section 4.
- PRD, architecture, schema, API contract, AI and retrieval design, memory and graph design, security model, MVP scope, roadmap, risk register: written here.
- Phase 1 broken into epics, stories and acceptance criteria: PLAN_PHASE1.md.
- Status: complete when this commit is on `main`.

## Phase 1: core foundation (next)

Goal: a self-hostable server that holds notes with authentication, workspaces, tags, links, search and import/export, while the static PWA keeps working unchanged.

1. Repository layout for `services/api` and `infrastructure/docker`, without moving the PWA.
2. FastAPI app skeleton: config from environment, structured logging, error shape, `/health`, OpenAPI.
3. Postgres schema and Alembic migrations for users, workspaces, memberships, notes, tags, links, attachments, audit_logs.
4. Auth: register, login, refresh, API tokens with scopes.
5. Workspaces and membership authorization on every route.
6. Notes CRUD with revision-based conflict detection, tags, links and backlinks.
7. Full text search in Postgres.
8. Attachment upload, storage adapter (local disk first), download with safe headers.
9. Import of a PWA backup (notes, folders, attachment bytes) and export in the same format.
10. Docker Compose with api and postgres, migrations on start, seed script.
11. Tests: unit, API contract, migration up/down, import/export round trip.
12. Docs updated to match the code.

Exit criteria: MVP_SCOPE.md definition of done.

## Phase 2: AI intelligence

Provider abstraction with chat, embed, rerank; chunking; embeddings in pgvector; hybrid search with fusion and reranking; RAG answers with citations; extraction of entities, relationships and candidate memories; classification and duplicate detection; evaluation set and metrics.

## Phase 3: memory and knowledge graph

Memory review workflow, consolidation, supersession, temporal validity, contextual injection with budgets; entity resolution and merge; relationship evidence; graph queries and overlay in the UI.

## Phase 4: productivity and integrations

Tasks from checkbox blocks with an aggregate view, projects, goals, calendar events, research workspace, learning items with spaced repetition, importers (Markdown folder, HTML, PDF text), automation rules with run logs.

## Phase 5: agents and protocols

MCP server with scoped tools (search_knowledge, retrieve_memory, create_note, update_note, find_related_knowledge, get_project_context, get_entity_profile, create_task, search_documents, get_knowledge_graph), permission model, audit for tool calls, agent workflows, A2A readiness.

## Phase 6: production maturity

Performance benchmarks with recorded numbers, security review, backup and restore drill, migration reliability, release process with changelog and versioning, documentation review.

## Standing constraints for every phase

- The live PWA never breaks and never requires the server.
- No feature ships without tests and documentation.
- No claim of success without a recorded run.
