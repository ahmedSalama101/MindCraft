# Testing Strategy

Status: draft v0.1 (2026-12-04). What runs today and what is planned.

## What runs today

- `npm run typecheck` (tsc --noEmit) on the PWA. Run on every change. **[EXISTS]**
- `npm run build` with CSP generation; a build failure is a hard stop. **[EXISTS]**
- Live verification after every deploy: a scripted browser run against the deployed URL exercising the changed features and asserting DOM and storage state. **[EXISTS, manual trigger]**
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

The PWA has no automated unit tests and no end-to-end suite in the repository. Verification today is a scripted live run plus typecheck and build. Closing that gap is Epic E8 in PLAN_PHASE1.md and includes adding vitest for the lib modules.

## Search performance, measured

`services/api/scripts/bench_search.py` seeds a corpus and times real searches through the same function the endpoint uses. The api-postgres CI job runs it on every push and publishes the result as a check annotation named `search-latency`, so the number below is reproducible rather than remembered.

Result on 2026-12-05, GitHub Actions runner, PostgreSQL 16:

```
notes=10000 queries=50 seed_seconds=1.1 p50_ms=12.1 p95_ms=13.5
```

Corpus: 10,000 notes of about 60 words drawn from 3,016 distinct terms, so a query term appears in roughly 2 percent of notes. The Phase 1 target for p95 was under 200 ms on 10k notes.

An earlier run of the same script measured p95 604 ms. That run's corpus drew its 60 words from a 25-word vocabulary, so nearly every note matched every query and `ts_headline` ran for thousands of rows. It exposed a real inefficiency: snippets were built for every match before the page was cut. Search now ranks and pages first and builds headlines only for the returned page, which is why the current number is 13 ms rather than 604 ms. The slow case is still slow by nature (a query that matches most of the corpus costs more), and that is stated here rather than averaged away.
