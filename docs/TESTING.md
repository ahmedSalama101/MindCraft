# Testing Strategy

Status: draft v0.2 (2026-12-05). What runs today and what is planned.

## What runs today

- `npm run typecheck` (tsc --noEmit) on the PWA. Run on every change. **[EXISTS]**
- `npm run build` with CSP generation; a build failure is a hard stop. **[EXISTS]**
- Browser checks are the Playwright suite in `e2e/`, run by `.github/workflows/e2e.yml` against the built export. A scripted pass against the deployed URL is not automated: after a deploy, the deployed build is checked by hand. **[PARTIAL]**
- `npm run test:e2e` (Playwright against the built `out/`): create, edit, delete, trash restore and purge behind both confirmations, backup export and import, and a reload after each flow, asserting the IndexedDB state rather than the screen. Runs in the CI job "Browser end-to-end". See `e2e/README.md`. **[EXISTS]**
- Dependency audit and pinned versions. **[EXISTS]**

## What is planned for the server (Phase 1)

| Layer | Tool | Scope |
| --- | --- | --- |
| Unit | pytest | domain services, validation, chunking, link parsing |
| API contract | pytest + httpx | every route in API_REFERENCE.md, status codes and error shapes |
| Database | pytest against a real Postgres in Docker | migrations up and down, constraints, indexes |
| Import/export | pytest | round trip with attachment hashes |
| Security | pytest | cross-workspace access returns 403, upload validation, token scopes |
| Frontend unit | vitest | lib/notes, lib/search, lib/tags, lib/markdown |
| End to end | Playwright against the built PWA | capture, search, attach, backup round trip |

## Rules

- A test that has not been run is not evidence. Reports quote the command and its result.
- Regression tests are added with the fix, not later.
- Retrieval and extraction get evaluation sets with expected ids, versioned in `tests/evaluation/`.
- No test may depend on a live model provider; adapters are faked at the interface boundary.
- CI runs lint, type check, unit, contract and migration tests on every pull request.

## Current gaps, stated plainly

The gap this section used to describe is closed: the PWA has unit tests in `lib/*.test.ts` (109 files, about 1,249 cases) and a browser end-to-end suite in `e2e/` (47 specs). Epic E8 in PLAN_PHASE1.md is the historical tracking item, not open work.

## Search performance, measured

`services/api/scripts/bench_search.py` seeds a corpus and times real searches through the same function the endpoint uses. The api-postgres CI job runs it on every push and publishes the result as a check annotation named `search-latency`, so the numbers below are reproducible rather than remembered.

Corpus: 10,000 notes of about 60 words drawn from 3,016 distinct terms, so a query term appears in roughly 2 percent of notes. The Phase 1 target for p95 was under 200 ms on 10k notes.

Three runs of the same script, GitHub Actions runners, PostgreSQL 16:

| Run | p50 | p95 | What changed |
| --- | --- | --- | --- |
| first | 591 ms | 604 ms | snippets built for every match, corpus with a 25-word vocabulary |
| second | 12.1 ms | 13.5 ms | rank and page first, then build headlines for the page only; realistic corpus |
| third | 445 ms | 452 ms | nothing changed in search; the same code measured 33 times slower |
| fourth | 16.0 ms | 17.7 ms | the benchmark now runs `ANALYZE notes` after seeding |

The third run is the interesting one. Nothing in the search code changed between the second and third runs, so the 33x difference was not a regression in the query path: a freshly bulk-inserted table has no statistics, the planner had no idea how many rows matched, and it fell back to a sequential scan. Production tables are kept analysed by autovacuum; the benchmark now does the same before it starts timing, which is why the fourth run is back in the same range as the second.

Two lessons are recorded here rather than smoothed over. A single benchmark number without the corpus and the table statistics behind it is not evidence. And a query that matches a large share of the corpus is still slow by nature: this number describes normal search, not the worst case.

## PWA tests (what runs today)

| What | Where | Runs |
| --- | --- | --- |
| Note logic: ids, caps, unknown fields dropped, folder normalisation | `lib/notes.test.ts` | `npm test`, CI job "Web app (unit tests)" |
| The rows below are a sample, not the list: 109 test files run in that job, one beside each module under `lib/` and `lib/editor/` | `lib/*.test.ts` | same |
| Query syntax and filtering | `lib/search.test.ts` | same |
| Arabic normalisation, BM25 ranking, related notes | `lib/retrieval.test.ts` | same |
| Inline and Arabic tags, code blocks ignored | `lib/tags.test.ts` | same |
| Backup parsing, versions 1 and 2, corrupt files, base64 | `lib/backup.test.ts` | same |
| The 27-payload XSS corpus, read as a DOM | `lib/xss-corpus.ts` + `lib/markdown.test.ts` | same |
| Lint | ESLint (`eslint.config.mjs`), ruff (`services/api/ruff.toml`) | CI jobs "Web app (lint, typecheck and build)" and "API" |
| Dependency audit | `npm audit --omit=dev`, `pip-audit` | CI, every push |

No number in this document is remembered: each one either names a command you can run or the CI job that printed it.
