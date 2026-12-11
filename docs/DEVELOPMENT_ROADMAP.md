# Development Roadmap

Status: v1.0 (2026-12-11), mission MC-ARCH-001. Audited commit `183216f`. This replaces `ROADMAP.md` and `PLAN_PHASE1.md` as the plan of record; both stay as the record of what was planned in Phase 1 and what actually landed.
Strategy: balanced vertical development. Each phase delivers something a person can use, end to end, on top of what already works. No phase is a platform built for a later phase to consume.

## 1. Dependency graph

```mermaid
graph LR
  P0[Phase 0<br/>alignment] --> P1[Phase 1<br/>unified knowledge foundation]
  P1 --> P2[Phase 2<br/>editor, graph, bookmarks]
  P1 --> P3[Phase 3<br/>intelligence and memory]
  P3 --> P4[Phase 4<br/>agent runtime and MCP]
  P2 --> P4
  P4 --> P5[Phase 5<br/>research, projects, execution]
  P5 --> P6[Phase 6<br/>A2A and ecosystem]
```

Two edges carry all the risk: `P1 -> P3` (memory without a durable corpus is a memory of one device) and `P3 -> P4` (agents without retrieval and memory are a chatbot with a credit card).

## 2. Phase 0: architecture alignment

Goal: the map matches the ground before anyone builds on it. This mission produces the documents; the phase closes when the claims in them are checkable.

| Feature | Scope | Depends on | Files / modules | Migration | Tests | Security | Acceptance | Rollback |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| Documentation truth gate | A test that fails when a document claims a table, a route or an ADR that does not exist | none | `services/api/tests/test_doc_truth.py` (new), `docs/`, `scripts/` | none | new test plus existing CI | none directly; prevents building on false claims | every `[EXISTS]` in the doc set resolves to a file, a route or a migration; every ADR reference resolves | revert the commit; no runtime effect |
| Drift repairs | The seven items in `ARCHITECTURE_GAP_ANALYSIS.md` section 11 | the gate above | `docs/DATABASE_SCHEMA.md`, `docs/ARCHITECTURE.md`, `docs/SECURITY_MODEL.md`, `docs/TESTING.md`, `docs/ROADMAP.md` | none | the gate | none | no document contradicts the code | revert |
| PR graveyard | Close the superseded PRs, decide the rest | none | GitHub only | none | CI on each rebase | none | fewer than 5 open human PRs, each with a decision recorded | reopen |
| ADR backfill | Write 0008 to 0011 and 0013 to 0020, or delete the references | none | `docs/adr/` | none | the gate | none | zero dangling ADR references | revert |

## 3. Phase 1: unified knowledge foundation

Goal: one person, two devices, the same notes, and a server that can answer a question about them. Everything is behind a flag that is off by default.

| Feature | Scope | Depends on | Files / modules | Migration | Tests | Security | Acceptance | Rollback |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| Sync contract | Per-note delta envelope, outbox, conflict copies | ADR-0030 | `lib/api-client.ts`, `lib/sync/` (new), `lib/store.ts`, `lib/merge-notes.ts` | none (endpoints exist) | unit with a fake transport, e2e against Compose, a flag-off regression run | token in IndexedDB, https only, no key in a URL | ADR-0007 criteria 1 to 3 | flag off |
| Account in the app | Sign in, sign out, delete account, token storage | sync contract | `components/`, `lib/api-client.ts` | none | e2e sign-in, sign-out, delete | no password in memory longer than the request; the app's own CSP | a person signs in on a phone and sees their notes | flag off |
| Chunks and embeddings | `chunks`, `embeddings`, pgvector, HNSW, generation column | ADR-0037 | `migrations/0009`, `api/services/chunking.py`, `api/services/embeddings.py` | additive; downgrade drops the tables and the extension | chunking parity against `lib/blocks` cases; tenant isolation | provider key in env only, no note text in logs | a note is chunked and embedded on write; re-embed rolls by generation | drop tables; search falls back to FTS |
| Hybrid search | FTS + vector + graph fusion with RRF k=60 | chunks and embeddings | `api/services/search.py`, `api/routers/search.py` | none | eval corpus with thresholds, `bench_search.py` regression | workspace filter on every leg | `mode=hybrid` returns ranked results on 10k notes inside the latency budget | flag back to `mode=fts` |
| Job table | A claimable row for ingestion and embedding | none | `migrations/0010`, `api/services/jobs.py` | additive | claim, retry, poison-message tests | no cross-workspace claims | a failed job retries twice and then parks visibly | drop the table |

## 4. Phase 2: editor, graph and bookmark experience

Goal: the writing and finding surfaces reach the quality the owner already asked for. This phase deliberately touches nothing in `lib/graph.ts`, `lib/graph-d3.ts` or `components/Graph.tsx` beyond what the owner's list requires.

| Feature | Scope | Depends on | Files | Migration | Tests | Security | Acceptance | Rollback |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| Editor defect list | The open items from the 54-item list: `autoCapitalize`, outline behaviour, the 2 MB note freeze, cross-tab delete | none | `components/Editor.tsx`, `lib/editor/`, `lib/blocks.ts` | none | unit plus the existing e2e specs, one new spec per fix | none | each item has a spec that fails before and passes after | per-fix revert |
| Bookmark recall | Resurface saved pages by topic, with the page text already stored | retrieval | `lib/bookmark-note.ts`, `lib/page-read.ts`, `components/` | none | e2e add, read, resurface | the stored page text is C1 data: never sent without the existing budget | a saved page comes back with its text and its source | revert |
| Search surface | One search box that shows which mode answered (words, meaning, both) | hybrid search | `components/`, `lib/search.ts` | none | e2e plus the corpora | shows what left the device when embeddings were used | a person can tell why a result matched | flag off |

## 5. Phase 3: intelligence and persistent memory

| Feature | Scope | Depends on | Files | Migration | Tests | Security | Acceptance | Rollback |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| Memory store | The three tables, the proposal queue, acceptance surface | Phase 1 sync, ADR-0033 scopes | `migrations/0011`, `api/services/memory.py`, `components/` | additive | 30-case accept/reject set, supersession tests | `memory:propose` cannot accept its own proposal | a memory shows its sources and can be rejected | drop tables |
| Extraction | Note to proposed memory, with quotes | memory store | `api/services/extraction.py`, jobs | additive | precision on a labelled sample | provider key in env; note text not logged | proposals arrive for a chosen space only | flag off |
| Server AI with provenance | Answers with citations and an `ai_runs` row | retrieval, memory | `migrations/0012`, `api/services/ai.py`, `api/routers/ai.py` | additive | citation resolution, groundedness sample | C2 data never sent without confirmation; cost cap | every answer names its sources and its cost | flag off |

## 6. Phase 4: multi-agent runtime and MCP

| Feature | Scope | Depends on | Files | Migration | Tests | Security | Acceptance | Rollback |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| Fine-grained scopes | Replace `read`/`write`/`admin` with the model in `AGENT_GOVERNANCE.md` | ADR-0033 | `api/core/deps.py`, `api_tokens`, `migrations/0013` | data migration of existing tokens, reversible | extend `test_scope_matrix.py`, escalation tests | this is the security phase | a read token cannot write, proven per tool | migration down restores the ladder |
| Runtime tables | `agent_definitions`, `agent_runs`, `agent_steps`, `agent_checkpoints`, `approvals` | none | `migrations/0014` | additive | checkpoint resume, idempotent replay | approval binding by argument digest | a killed run resumes without repeating an effect | drop tables |
| Guardian | Pure function over principal, tool, arguments, grant | runtime tables | `api/services/guardian.py` | none | deny-by-default matrix, injection corpus | the whole point | every tool call is decided by code, not by a prompt | revert |
| Orion and specialists | Plan, dispatch, budget, checkpoint | Guardian, ADR-0032 | `api/services/agents/` | additive | one e2e run per agent with a fake model | tiers T0 to T3 enforced | a task completes with citations, or stops for approval | disable the definition |
| Mission Control | What ran, what it cost, what it touched, stop it | runtime | `components/`, `api/routers/agents.py` | none | e2e run, inspect, cancel | audit rows readable by their owner only | a person can stop a run in one tap | revert |
| MCP server | The tool surface in `MCP_INTEGRATION.md` | scopes, Guardian | `api/routers/mcp.py` | client table | 403 matrix, audit coverage, Compose integration | no write tool without a scope | an outside client reads and cannot write | revoke tokens, disable the router |

## 7. Phase 5 and 6, at feature granularity only

Phase 5 (research, projects, execution): Athena with a source allowlist and a citation requirement; project state derived from notes plus tasks; the Learning agent on the existing revision history. Phase 6 (A2A, ecosystem): the peer model in `A2A_INTEGRATION.md`, a plugin surface only after the command layer and settings schema can carry one, and automation rules that reuse the approval machinery rather than inventing a second one.

Neither phase is scheduled in detail here on purpose. Their shape depends on what Phase 4 proves about cost, latency and the approval flow, and a detailed plan for them now would be the speculative document this mission exists to prevent.

## 8. The first three implementation tickets

Each is small enough to review in one sitting, testable on its own, and reversible.

### T-1: Documentation truth gate and drift repairs (Phase 0)

- **Scope**: fix the seven drift items in `ARCHITECTURE_GAP_ANALYSIS.md` section 11, add an index of ADRs with their status, and add a CI test that fails when a document claims a table, a route or an ADR that does not exist.
- **Dependencies**: none. This ticket blocks every other ticket's trustworthiness.
- **Files**: `docs/DATABASE_SCHEMA.md`, `docs/ARCHITECTURE.md`, `docs/SECURITY_MODEL.md`, `docs/TESTING.md`, `docs/ROADMAP.md`, `docs/adr/README.md` (new), `services/api/tests/test_doc_truth.py` (new), `scripts/`.
- **Migration**: none.
- **Tests**: the new test, in the shape of the existing `services/api/tests/test_schema_drift.py` (it reads the migrations and the model and compares). It reads `docs/` and the migration and router sources and compares the other way: a table named in a document must exist in a migration or be inside a `[PLANNED]` section, and an `ADR-00NN` reference must resolve to a file.
- **Security**: none directly. It removes the class of error the mission calls "unverified feature completion", which is what let a memory schema be documented for a week without existing.
- **Acceptance**: CI green; zero dangling ADR references; `DATABASE_SCHEMA.md` describes IndexedDB v3, settings schema 8, the `semantic` store and the `spaces` index; `SECURITY_MODEL.md` states the scopes the code actually has.
- **Rollback**: revert the commit. No runtime effect.

### T-2: Sync contract and outbox, flag off (Phase 1)

- **Scope**: a typed client for the existing notes API, a per-note outbox over the writes the app already commits, conflict handling that produces a conflict copy using the existing merge helper, and a settings flag ("connect a server") that is off by default. No UI beyond sign-in.
- **Dependencies**: T-1. ADR-0030 written first.
- **Files**: `lib/api-client.ts` (new), `lib/sync/outbox.ts`, `lib/sync/delta.ts` (new), `lib/store.ts` (read-only hooks), `lib/merge-notes.ts` (reuse), `components/` (sign-in only), `e2e/sync.spec.ts` (new).
- **Migration**: none. The server already has note CRUD, `If-Match` revision conflicts and restore.
- **Tests**: unit tests with a fake transport that assert the exact request shape and the conflict branch; an e2e against the Compose stack with two browser contexts; the whole existing e2e suite run with the flag off, which must be unchanged.
- **Security**: the token lives in IndexedDB, never in `localStorage` or a URL; https only; the server's CORS allowlist already exists; a signed-out device keeps working.
- **Acceptance**: ADR-0007 criteria 1 to 3 hold on two contexts; a conflict produces two notes and never one; with the network off every existing spec still passes.
- **Rollback**: the flag is off by default, so shipping the code changes nothing until someone turns it on; reverting the commit removes the client.

### T-3: Server retrieval foundation (Phase 1)

- **Scope**: migration `0009` (the `vector` extension, `chunks`, `embeddings`, an HNSW index, a `generation` column), chunking that follows the editor's block semantics, an embedding client on the server, and `mode=hybrid` in the search service with RRF k=60. Ingestion runs from the existing note write path plus a job row.
- **Dependencies**: T-2 for the corpus to be worth indexing; ADR-0037 settled the key: the owner's own, set as `EMBEDDING_API_KEY`.
- **Files**: `services/api/migrations/versions/0009_chunks_and_embeddings.py`, `api/services/chunking.py`, `api/services/embeddings.py`, `api/services/search.py`, `api/routers/search.py`, `scripts/bench_search.py`, `services/api/tests/test_hybrid_search.py` (new).
- **Migration**: additive. Downgrade drops the two tables, the index and the extension, and leaves the 16 existing tables untouched, which the existing `downgrade base` CI job verifies.
- **Tests**: chunking parity against the cases in `lib/blocks.test.ts` and `docs/query-corpus.json`; hybrid returns ranked results; the eval set with thresholds; the 10k-note benchmark; every existing FTS test unchanged; a tenant-isolation test that a chunk from another workspace can never appear.
- **Security**: the embedding provider key is an environment secret, never a request body; note text never enters a log line; ingestion writes an audit row; `mode=fts` stays the default until the eval says otherwise.
- **Acceptance**: `mode=hybrid` answers on a 10k-note corpus inside the published latency budget, with citations that resolve to a note and a heading; the FTS path is byte-identical when the mode is not requested; the app on the audited commit behaves exactly as it does today.
- **Rollback**: drop the tables and the extension; the endpoint answers `400` for hybrid again, which is where it is today.

## 9. What is deliberately not in the first three

Agents, memory, MCP and A2A. Each depends on the three above, and each is expensive to get wrong: an agent with today's coarse scopes could write with a read token, and a memory store built before the corpus is durable would remember one device.
