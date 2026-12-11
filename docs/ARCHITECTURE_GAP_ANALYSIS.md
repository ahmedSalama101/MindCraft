# Architecture Gap Analysis

Status: v1.0 (2026-12-11), mission MC-ARCH-001.
Audited commit: `183216f1ac587bfe96bb012041cce17668821b20`, 2026-12-11 08:52 +0200. `git ls-remote origin main` returned this SHA at 09:55 and again at 09:56 EET, so `main` had not moved during the audit. Another agent is shipping to `main` today; anything after this SHA is outside this audit and is not described here.
Method: every verdict below comes from reading the tree at that commit, not from the docs. Where a document and the code disagree, the code is reported and the disagreement is listed in section 11. Where a check needed a running service (CI results, the deployed API), the row says UNVERIFIED and what would settle it.

## 1. Frontend architecture

| Item | Verdict | Evidence |
| --- | --- | --- |
| Next.js static export, App Router | EXISTS | `next.config.mjs` (`output: "export"`, `basePath`), `app/page.tsx` renders `components/App.tsx` |
| Single-page shell, no router | EXISTS | `components/App.tsx`, 2,509 lines, holds tabs, palette, panels, list and editor mounting |
| Editor on CodeMirror 6 | EXISTS | `@codemirror/*` 6.x pinned in `package.json`; `components/CodeMirrorSurface.tsx` (196 lines), `lib/editor/codemirror-setup.ts` |
| Live preview, transclusion, regex find, undo ownership | EXISTS | `lib/editor/live-preview.ts`, `lib/embed.ts`, `lib/editor/regex.ts` + `replace.ts`, `lib/editor/undo-routing.ts`; ADR-0021/0022/0023/0028 |
| Command layer (registry, queue, history, keymap, palette) | EXISTS | `lib/commands/{registry,queue,history,keymap,palette,session,note-commands}.ts`, each with a test |
| IndexedDB store, version 3 | EXISTS | `lib/store.ts`: `DB_NAME="mindcraft"`, `DB_VERSION=3`, stores `docs`, `settings`, `semantic` |
| Multi-space notebooks | EXISTS | `lib/spaces.ts` (ADR-0024); keys `workspace:<spaceId>` and `spaces` |
| Attachment bytes in a second database | EXISTS | `lib/attachments.ts`, DB `mindcraft-files` |
| Settings with schema version 8 and per-field migration | EXISTS | `lib/settings.ts`, `SETTINGS_SCHEMA_VERSION = 8` |
| Offline app shell | EXISTS | `public/sw.js`, registered in `components/App.tsx`; `e2e/sw-cache.spec.ts` |
| Paint-critical preferences mirrored to localStorage | EXISTS | `lib/theme.ts` / `lib/settings.ts` mirror read before first paint |
| Strict CSP injected per build | EXISTS | `scripts/csp.mjs`, `scripts/csp-policy.mjs`, `npm run build` runs it; `e2e` asserts the app boots under it |
| **PWA calls the API** | **MISSING** | no API base URL, no fetch to `services/api` anywhere in `lib/` or `components/`; the only `fetch` uses are the model provider (`lib/ai.ts`), embeddings (`lib/embedding-providers.ts`) and the page reader (`lib/preview-freshness.ts`, `lib/page-read.ts`) |
| **Account, sign-in, sync** | **MISSING** | no auth UI, no token storage, no outbox |

## 2. Backend architecture

| Item | Verdict | Evidence |
| --- | --- | --- |
| FastAPI app, modular routers | EXISTS | `services/api/api/main.py`: 11 routers mounted under `/api/v1`, error handlers, CORS, security headers, request-id middleware |
| Postgres + SQLAlchemy 2 + Alembic | EXISTS | `requirements.txt` (fastapi 0.115.6, SQLAlchemy 2.0.58, alembic 1.20.1, psycopg 3.3.9), `api/db/models.py`, `migrations/` |
| Auth: argon2, JWT access + refresh rotation | EXISTS | `api/core/security.py`, `api/routers/auth.py` (`/register`, `/login`, `/refresh`, `/logout`, `/change-password`, `/me`), `tests/test_auth.py`, `test_change_password.py`, `test_token_lifetime.py` |
| API tokens with a scope ladder | EXISTS | `api/core/deps.py`: `ALL_SCOPES = {read, write, admin}`, `SCOPE_LADDER`, `ROLE_SCOPE`; `tests/test_token_scope_escalation.py`, `test_token_quotas.py` |
| Tenancy and membership checks on every object read | EXISTS | `api/core/deps.py` (`require_note`, workspace dependencies), `tests/test_scope_matrix.py` |
| Rate limits | EXISTS | `api/core/rate_limit.py` (auth endpoints per address and per account), per-principal quotas (120 req/min, 20 uploads/h per token); `tests/test_rate_limit.py`; in-process only, stated as such in `CHANGELOG.md` |
| Audit log | EXISTS | `api/routers/audit.py` (`/workspaces/{id}/audit`, `/audit/me`), `audit_logs` table, `tests/test_audit.py` |
| Attachments with local-disk and S3 adapters | EXISTS | `api/services/storage.py`, `api/services/filetypes.py`, `tests/test_storage_s3.py`, `test_filetypes.py` |
| Backup export and import on the server | EXISTS | `api/routers/backup.py`, `api/services/backup.py`, fixtures `backup-v3.json`, `backup-v4.json` |
| Postgres full-text search | EXISTS | `notes_fts` GIN index on a `to_tsvector('simple', ...)` over title and body (`migrations/0001_initial.py`, `models.py`); `api/services/search.py`; `scripts/bench_search.py` run in CI on 10k notes |
| Saved searches | EXISTS | `saved_searches` table, `api/routers/search.py` |
| Collections | EXISTS | `collections`, `note_collections`, `api/routers/collections.py`, `tests/test_collections.py` |
| Hybrid or vector search | **MISSING** | `api/routers/search.py` answers `400` with "Hybrid search needs embeddings, which arrive in Phase 2"; no `chunks`/`embeddings` table, no `vector` column, no `create extension vector` in any migration |
| AI on the server | **MISSING** | no AI router, no provider client, no `ai_runs` table |
| Memory, graph entities, tasks, jobs, agents | **MISSING** | none of these tables exists in `migrations/versions/0001`-`0008` |
| Background worker | **MISSING** | no worker process, no job table; `docker-compose.yml` runs the API and Postgres only |
| Password reset, email verification, account deletion | **MISSING** | not in `api/routers/auth.py`; `docs/API_REFERENCE.md` lists them as missing |

## 3. Database and migrations

16 tables exist, created by 8 migrations: `users`, `workspaces`, `memberships`, `api_tokens`, `notes`, `tags`, `tag_corrections`, `orphaned_files`, `collections`, `note_collections`, `note_tags`, `links`, `attachments`, `audit_logs`, `refresh_tokens`, `saved_searches`.

The only extension created is `citext` (`0001_initial.py`). The Compose and CI Postgres image is `pgvector/pgvector:pg16`, so the extension is available and unused.

CI proves the migration path in two directions: `alembic upgrade head --sql` must generate SQL, and `alembic downgrade base` must leave zero tables in `public` (`.github/workflows/ci.yml`, job `api-postgres`). `tests/test_schema_drift.py` fails when a migration creates an index the model does not declare, and when the model declares one no migration creates.

**Documented but not migrated:** `memories`, `memory_versions`, `memory_sources`, `entities`, `relationships`, `mentions`, `evidence`, `chunks`, `embeddings`, `tasks`, `projects`, `conversations`, `messages`, `ai_runs`, `jobs`. `docs/DATABASE_SCHEMA.md` writes them out as DDL under headings 6 to 8 without a `[PLANNED]` label on the section as a whole, which is exactly the inference the mission forbids. Section 11 lists it as drift.

## 4. API endpoints

50 route declarations across 11 routers, counted by parsing the decorators rather than by grep (a grep for `@router.` misses the root health alias, which is declared on `root_router`): health 3, auth 6, tokens 3, workspaces 9, notes 7, tags 3, search 5, attachments 3, backup 2, audit 2, collections 7. 49 sit under `/api/v1` and one is the root `/health` alias. They are described in `docs/API_REFERENCE.md`, whose "Planned surface" section correctly separates the routes that do not exist (note history, AI, memory, graph, jobs) from those that do.

## 5. AI functionality

| Item | Verdict | Evidence |
| --- | --- | --- |
| Eleven named AI features | EXISTS | `lib/ai.ts`, `AI_FEATURES`: ask, draft, summarize, tasks, related, weekly, tags, duplicates, translate, selection, hidden |
| Six of them off until switched on | EXISTS | `lib/ai.ts`, `OFF_BY_DEFAULT`; `e2e/ai-feature-discoverability.spec.ts` |
| Answers cite the notes they used | EXISTS | `lib/answer.ts` (`Source` with note id, heading path, quote, chars, `updatedAtAnswer`) |
| Hard budget on what leaves the device | EXISTS | `lib/answer.ts`, `ANSWER_LIMITS` (6 notes, 1,000 chars per passage, 6,000 chars total); `lib/answer.test.ts` |
| Provider allowlist, https only, no arbitrary URL | EXISTS | `lib/allowed-hosts.json`, `lib/ai.ts` (`aiProvider` rejects non-https, ports, query strings) |
| Key stored on device only, session-only option | EXISTS | `lib/ai.ts` (`AI_KEY` in IndexedDB, `sessionStorage` when "remember" is off) |
| Local TF-IDF "related notes", no key needed | EXISTS | `lib/retrieval.ts`, `lib/hidden-links.ts`, `lib/related` path in `lib/ai.ts` |
| Semantic search, opt-in per space, int8 vectors on device | EXISTS | `lib/semantic.ts`, `lib/semantic-store.ts` (generation + approval tokens), `lib/embedding-providers.ts` (6 providers with model, dimension, privacy note) |
| Server-side AI, run provenance, cost accounting | **MISSING** | no `ai_runs`, no server AI router; nothing records which model produced which answer beyond the device |

## 6. Editor

CodeMirror 6 with a custom live-preview layer, a 24-entry slash menu, a fixed 342x160 writing island on phones (`e2e/writing-island.spec.ts` measures it), bidi handling (`lib/editor/line-direction.ts`, `e2e/editor-bidi.spec.ts`), caret placement rules (`lib/editor/caret.ts`, `lib/caret-point.ts`), a block splitter with caps that falls back to source rather than hang (`lib/blocks.ts`), and an undo model owned by the note body (ADR-0028). Known open defects are listed in `docs/RISK_REGISTER.md` and in the owner's 54-item editor list; two of them are still open on this commit: `autoCapitalize` is not set on the editor and title fields, and a 2 MB note opened by hand still freezes for several seconds.

## 7. Graph

EXISTS and verified by its own specs: `lib/graph.ts` (spatial-grid repulsion, neighbour caps, settle detection), `lib/graph-d3.ts` (a second solver written to d3's arithmetic, with a measurement test comparing them), `components/Graph.tsx` (canvas, 678 lines), colour groups, a layout switch, a pause that freezes drift, a local graph with a depth slider, filters, and perf specs `e2e/graph.spec.ts`, `e2e/graph-local.spec.ts`, `e2e/graph-perf.spec.ts`. The mission's instruction to preserve the graph and its visual improvements is satisfied by leaving these files untouched.

The concept graph (entities, typed relationships, evidence) does not exist; `docs/KNOWLEDGE_GRAPH.md` describes it as PLANNED and that is accurate.

## 8. Search

Three layers exist in the browser: operator parsing (`lib/search.ts`: `tag:`, `path:`, quoted phrases, plain words), ranked passage retrieval (`lib/retrieval.ts`: normalisation for Arabic, stopwords, title weighting 4, reciprocal rank fusion with k=60, block-aware passages), and optional embeddings (`lib/semantic.ts`). Corpora with expected results are versioned in `docs/*.json` and run by `lib/query-corpus.test.ts`, `lib/retrieval-bench.test.ts`, `lib/semantic-eval.test.ts`. The server has FTS only (section 2). The gap is not search quality in the app; it is that nothing on the server can answer a question the same way, so hybrid mode has no server leg.

## 9. Backup and recovery

EXISTS at version 4: one JSON file with notes, folders, spaces, attachment bytes (base64), per-note revisions and device settings (`lib/backup.ts`, `lib/import-check.ts`). Import is all or nothing: a bad record refuses the whole file and the bytes already written are taken back (`CHANGELOG.md`, "Unreleased / Fixed"). Older backups (v1 to v3) still import. `lib/rescue.ts` and `components/RescueSection.tsx` give a path back when the store cannot be read. The device erase control removes notes, bytes, caches and the service worker and then re-reads to prove it.

The gap is server-side durability: the API can export and import a workspace (`api/routers/backup.py`), but since the app never calls it, the only copy of a real notebook is on one device.

## 10. Tests, CI and documentation

| Item | Verdict | Evidence |
| --- | --- | --- |
| Unit tests | EXISTS | 109 vitest files, about 1,249 `it`/`test` blocks; `vitest.config.mts`, `lib/test-setup.ts` |
| End-to-end | EXISTS | 47 Playwright specs in `e2e/`, run against the built export (`e2e/serve.mjs`) |
| Visual regression | EXISTS | `playwright.visual.config.ts`, `e2e/visual-baseline/`, `e2e/visual.spec.ts` |
| Performance gates | EXISTS | `scripts/metrics.mjs` with `metrics.baseline.json`; `e2e/search-perf.spec.ts`, `e2e/graph-perf.spec.ts` |
| API tests | EXISTS | 37 files under `services/api/tests/`, including migrations up and down, scope matrix, token escalation, S3, rate limits |
| CI breadth | EXISTS | `.github/workflows/ci.yml` has 6 jobs (web, web-tests, vercel, api, api-postgres, compose) plus `e2e.yml` and `visual.yml`; pip-audit runs with 7 ignored advisories documented in the workflow |
| Last green run | **UNVERIFIED** | not readable from the repository; would need a check on the `main` commit's workflow runs |
| Document set | PARTIAL | see section 11 |

## 11. Documentation drift (each item is a defect to fix)

1. `docs/DATABASE_SCHEMA.md` says the browser database is at version 2 and the settings record at `schemaVersion: 3`. The code is at IndexedDB version 3 (`lib/store.ts`) and settings schema 8 (`lib/settings.ts`), and neither the `semantic` store nor the `spaces` index is described.
2. `docs/ARCHITECTURE.md` lists "Notes in IndexedDB instead of localStorage" as "In review (PR #3)". It shipped long ago; PR #3 is not in the open list.
3. `docs/SECURITY_MODEL.md` claims token scopes `notes:read`, `notes:write`, `ai:chat`, `memory:read`, `memory:write`, `graph:read`. The code has three scopes, `read`, `write`, `admin` (`api/core/deps.py`). The finer model does not exist and must not be assumed by any agent or MCP design.
4. `docs/DATABASE_SCHEMA.md` sections 6 to 8 present memory, graph and intelligence tables as DDL. No migration creates them.
5. ADRs referenced by code and docs but absent from `main`: 0008, 0009, 0010, 0011, 0013, 0014 (20 references), 0015 to 0020. They live in unmerged branches. A reader following a reference lands nowhere.
6. `docs/TESTING.md` still describes a manual "live verification after every deploy" script and calls the e2e suite a Phase 1 item in one paragraph while describing it as existing in another.
7. `docs/ROADMAP.md` and `docs/PLAN_PHASE1.md` predate spaces, semantic search, the command layer and the revisions work, so their "current phase" is stale.

## 12. Open pull requests and branch conflicts

22 PRs open. Eleven are human-authored and **every one of the eleven conflicts with `main`**, measured with `git merge-tree --write-tree main <branch>` after a full fetch:

| PR | Branch | Ahead | `main` moved since the branch point | Conflict |
| --- | --- | --- | --- | --- |
| 113 | `fix/tap-keyboard` | 2 | 114 | yes |
| 98 | `feat/read-performance` | 3 | 306 | yes |
| 62 | `feat/component-pass` | 11 | 425 | yes |
| 49 | `docs/retention-audit-persistence` | - | 468 | yes |
| 34 | `docs/contradiction-pass` | 6 | 496 | yes |
| 31 | `docs/canonical-origin` | - | 522 | yes |
| 25 | `docs/adr-0009-0010-0011` | - | 541 | yes |
| 33 | `feat/cross-tab-writes` | 4 | 541 | yes |
| 24 | `feat/canonical-document-model` | 5 | 541 | yes |
| 2 | `fix/auth-rate-limits-cors-and-security-headers` | 1 | 569 | yes |
| 1 | `fix/api-token-privileges-and-jwt-secret` | 1 | 569 | yes |

Two of them are already superseded by `main` and should be closed rather than rebased: PR #33's cross-tab capability is on `main` (`lib/write-queue.ts`, `lib/cross-tab.test.ts`, per-note writes with revision checks), and PR #2's rate limits, CORS allowlist and security headers are on `main` (`api/core/rate_limit.py`, `api/core/http_security.py`). The remaining nine need a per-PR decision: rebase, re-implement against today's code, or close. The other eleven open PRs are dependabot, including `fastapi 0.115.6 -> 0.165.0`, which CI deliberately pins against because of seven ignored advisories documented in `ci.yml`.

## 13. Architectural duplication

1. **Two note stores, two conflict rules.** The device stores `{notes, folders}` per space; the server stores one row per note with a revision. The rules agree in principle (ADR-0004) and there is no code that enforces the agreement, because no sync exists. This is the duplication that matters: the first sync ticket has to make the two agree, or the app will have two truths.
2. **Two search implementations.** `lib/search.ts` + `lib/retrieval.ts` in the browser, `api/services/search.py` on the server, with different tokenisers (the browser normalises Arabic and strips stopwords; Postgres uses `simple`). A hybrid mode must pick one ranking contract or the same query will rank differently in two places.
3. **Two backup formats.** `lib/backup.ts` v4 (one JSON with base64 bytes) and the server's import/export (`api/services/backup.py`, with fixtures at v3 and v4). They are close enough to be one format and are not yet tested against each other in either direction.
4. **Two markdown pipelines.** `lib/markdown.ts` in the app, `api/services/markup.py` on the server. Only the app's is authoritative; the server's exists for extraction and should be described as such or deleted.
5. **Two settings truths.** `lib/settings.ts` (device, schema 8) and `workspaces.settings jsonb` (server, unused). Decide which one wins before sync, or a person's theme and their server workspace will disagree.

## 14. Security and data-integrity risks

Ordered by what would hurt most, with the evidence for each.

1. **One device is the only copy.** No sync, no server backup of real notes, and a browser can clear IndexedDB. The backup file is the only durable copy (`README.md` says so plainly). Risk: total loss from a cleared browser or a lost phone.
2. **Token scopes are coarser than the documents claim.** `read`/`write`/`admin` means a token made for reading notes can write them. Any MCP or agent tool surface built on this ladder inherits that. Blocks the governance design until ADR-0033.
3. **Rate limits are per process.** `api/core/rate_limit.py` and the per-principal quota both live in a dict; two instances double every limit. Documented in `CHANGELOG.md`; fine on one Render instance, wrong the moment it scales.
4. **Seven ignored advisories on a pinned Starlette/FastAPI pair.** Deliberate and documented in `ci.yml`; the upgrade is its own task because FastAPI 0.162 was observed crashing under its own telemetry middleware. Not a silent risk, but it is a dated one.
5. **The AI key is in the browser by design.** Correct for local-first, and it means an XSS is a key theft. The mitigations exist (strict CSP, one DOMPurify path, XSS corpus, allowlisted hosts); they must be re-proven every time the renderer changes, which is what `lib/xss-corpus.ts` is for.
6. **Prompt injection is unmitigated on the way in.** `lib/page-read.ts` pulls third-party page text into a note, and that text can reach a model as context. Today the blast radius is small because the model has no tools. It stops being small in Phase 4, which is why `AGENT_GOVERNANCE.md` makes tool authority a server-side check rather than a prompt instruction.
7. **Server import is less strict than device import.** The device refuses a bad backup whole (`lib/import-check.ts`, 32 tests). The server's importer has its own validation and its own fixtures; the two have not been tested against each other.
8. **Audit coverage is uneven.** `audit_logs` and its routes exist and are tested, but only some writes record rows; there is no statement in the docs of which actions are audited. Governance needs that list to be exhaustive, not illustrative.

## 15. Unverified

| Item | Why | What settles it |
| --- | --- | --- |
| CI status on `183216f` | workflow runs are not in the repository | check the commit's checks on GitHub |
| The deployed API's behaviour and migration version | not called from this audit | `GET /api/v1/ready` on the Render service |
| Whether `main` moved after 09:56 EET on 2026-12-11 | another agent is shipping today | re-read `git ls-remote` before any merge |
| Live model provider behaviour and quotas | outside the repository | a call with a real key, which this audit did not make |
