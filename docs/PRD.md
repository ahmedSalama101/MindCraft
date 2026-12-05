# MindCraft Product Requirements Document

Status: draft v0.1 (2026-12-04). Owner: Ahmed Salama. Written from the Master Product and Engineering prompt of 2026-12-04.

Every claim about today's product is marked **[EXISTS]** (implemented and verified in the live app) or **[PLANNED]** (designed, not built). Nothing here describes a feature as working unless it has been run.

## 1. Product

MindCraft is an open-source, local-first personal knowledge and memory system. A phone-first web app today, a self-hostable knowledge platform with AI, memory and a knowledge graph over time.

Core loop: CAPTURE -> PROCESS -> STRUCTURE -> CONNECT -> UNDERSTAND -> REMEMBER -> RETRIEVE -> SYNTHESIZE -> ACT -> LEARN.

Positioning: not a note app with an AI button bolted on. The differentiator is memory with provenance: every AI answer, extracted entity and generated memory keeps a link back to the note, file or message it came from, and stays editable and deletable by the user.

## 2. Users

Primary: one technical owner (Ahmed) working entirely from a phone, wanting notes that survive, search well and answer questions about his own material.
Secondary: developers and researchers who want a self-hosted knowledge base with AI they control, using their own model keys.

## 3. Constraints that shape every decision

1. The owner has no laptop. Every user-facing flow must work on a 390px wide touch screen first.
2. The live app is a static site on GitHub Pages. It must keep working with no server, no account and no network beyond the first load. **[EXISTS]**
3. Any server component is optional and self-hosted by whoever wants it. The owner must never be required to run anything. **[PLANNED]**
4. Data belongs to the user: plain files out (Markdown, JSON backup with attachments), no lock-in, no telemetry.
5. AI is bring-your-own-key. No provider is hard-coded into core logic. **[EXISTS for chat; PLANNED for embeddings]**
6. No feature ships as a mockup. A button that does nothing is a defect.

## 4. What exists today (v0.9.0)

- Markdown notes with folders, tags, wiki links, backlinks, outline pane. **[EXISTS]**
- Search with operators (`tag:`, `path:`, exact phrase) and a command palette. **[EXISTS]**
- Graph view with title, folder and tag filters plus an orphans toggle. **[EXISTS]**
- Templates folder and note-from-template. **[EXISTS]**
- Attachments stored on the device in IndexedDB, rendered inline or as download links. **[EXISTS]**
- Backup export/import of notes, folders and attachment bytes in one JSON file. **[EXISTS]**
- Daily notes, quick capture, light and dark themes, offline app shell via service worker. **[EXISTS]**
- Bring-your-own-key AI: Gemini and OpenAI-compatible chat, with note context. **[EXISTS]**
- Security posture: strict CSP, sanitized Markdown, sanitized imports, pinned dependencies, private vulnerability reporting. **[EXISTS]**

## 5. What is missing against the master prompt

Grouped by the prompt's own phases. Detail in ROADMAP.md and PLAN_PHASE1.md.

- Phase 1 core foundation: server API, authentication, workspaces, Postgres schema, migrations, Docker Compose, automated test suites. **[BACKEND ONLY]**: built in `services/api` and tested in CI, and the PWA does not call it yet.
- Phase 2 intelligence: embeddings, chunking, hybrid retrieval, RAG with citations, classification, entity extraction. **[PLANNED]**
- Phase 3 memory and graph: persistent memory with temporal validity, consolidation, entity resolution, relationship extraction, graph queries. **[PLANNED]**
- Phase 4 productivity and integrations: tasks, projects, calendar, research workspace, learning, importers, automation. **[PLANNED]**
- Phase 5 agents: MCP server, scoped agent tools, workflows, A2A readiness. **[PLANNED]**
- Phase 6 maturity: evaluation harness, performance benchmarks, security review, release process. **[PLANNED]**

## 6. Requirements by module

Each module lists the smallest version worth building, then the full ambition from the master prompt. The MVP column says whether it is in Phase 1.

### 6.1 Capture
- MVP: quick capture to daily note, paste or upload a file, mobile share target. Partly **[EXISTS]** (quick capture), share target **[PLANNED]**.
- Later: PDF, DOCX, HTML, image OCR, audio transcription, YouTube transcripts, web clipper, email ingestion, folder import. Ingestion pipeline with fingerprints, duplicate detection, status and retries.

### 6.2 Knowledge management
- MVP: notes, folders, tags, wiki links, backlinks, properties, collections, saved searches, import/export. **[EXISTS]** except properties, collections and saved searches. **[PLANNED]**
- Later: block references, comments, version history, trash with recovery, table, gallery, kanban, calendar and canvas views.

### 6.3 AI knowledge engine
- MVP: provider abstraction, chat over selected notes with citations to note titles and lines. **[EXISTS]**: the app sends up to six notes picked by local search and shows which ones were sent.
- Later: extraction of people, organizations, projects, dates, tasks and decisions; automatic tagging and classification; contradiction and staleness detection; synthesis across documents with evidence separated from inference.

### 6.4 Memory engine
- MVP: memory records with type, source, confidence, valid-from and valid-to, plus list, edit and delete in the UI. **[PLANNED]**
- Later: consolidation, conflict detection, importance scoring, expiry policies, contextual injection with token budgets.

### 6.5 Retrieval
- MVP: full-text search in Postgres, then hybrid search with vectors and reranking. **[PLANNED]** (today: client-side substring and operator search **[EXISTS]**).
- Later: query understanding, graph expansion, saved searches, result explanations, evaluation metrics (precision@k, recall@k, MRR, nDCG, citation coverage).

### 6.6 Knowledge graph
- MVP: entities and relationships extracted from notes with source references and confidence, browsable per entity. **[PLANNED]**
- Later: entity resolution and merging, temporal relationships, graph search and traversal, interactive visualisation.

### 6.7 Productivity, research, learning
- MVP: tasks as checkbox blocks inside notes with an aggregated task list. **[PLANNED]**
- Later: projects, goals, calendar, meeting notes, decision journal, research workspaces, flashcards and spaced repetition.

### 6.8 Automation and agents
- Later: trigger, condition and action rules with run logs; MCP server exposing scoped tools; specialized agents with permission scopes and audit logging.

## 7. Non-goals for Phase 1

- Multi-user collaboration and real-time editing.
- Mobile native apps.
- Microservices, message queues, Kubernetes.
- Paid hosting. MindCraft stays self-hosted or static.
- Training or fine-tuning models.

## 8. Success measures

Phase 1: a fresh clone runs `docker compose up`, serves the API with migrations applied, passes its tests, and the static PWA still works untouched. Every API endpoint has a contract test. The owner's live app shows no change in behaviour.

Later phases: retrieval precision@10 measured on a fixed query set, citation coverage above 90 percent on those queries, p95 search latency under 400 ms on a 10k note corpus, zero unreviewed AI writes to memory.

## 9. Open product decisions

1. License: Apache-2.0, chosen by the owner on 2026-12-04 (previously MIT). See ADR-0002.
2. Whether the PWA should sync to a self-hosted server in Phase 1 or stay purely local until Phase 2. Current plan: local until the API is proven, then an explicit opt-in sync.
3. Whether memory creation requires per-item approval by default. Decided: yes. Every AI-created memory waits for a human to accept it, and there is no opt-out (ADR-0011 invariant 8).
