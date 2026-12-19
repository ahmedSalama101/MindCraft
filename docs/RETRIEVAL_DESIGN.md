# Retrieval Design

Status: v1.1 (2026-12-11), mission MC-ARCH-001 T-5. The browser pipeline EXISTS and is measured. The server pipeline is now PARTIAL in a different way: full text works, `mode=hybrid` fuses full text with vectors, and the storage for vectors exists (migration `0010_retrieval`: `chunks`, `embeddings`). What does not exist is an embedding provider: the owner supplies his own key (ADR-0037, accepted 2026-12-11), and until it is set hybrid answers from full text alone and marks the response `partial: true`. This document describes what runs, then what should run, and keeps them apart.

## 1. What runs today, in the app

```
query -> parseQuery (lib/search.ts)          tag:, path:, "exact phrase", plain words
      -> indexableText (lib/index-text.ts)   frontmatter and %%comments%% excluded
      -> blocksOf (lib/blocks.ts)            block-aware passages, capped, falls back to source
      -> rankWith (lib/retrieval.ts)         BM25-shaped term scoring, title weight 4,
                                             reciprocal rank fusion k=60, open-note boost 0.5/(k+1)
      -> optional embeddings (lib/semantic.ts) int8 vectors in IndexedDB, per space, opt-in
      -> answer assembly (lib/answer.ts)     6 notes, 1,000 chars per passage, 6,000 total
```

Three details that matter more than the ranking function:

- **Arabic is a first-class case.** Both the text and the stopword list are normalised for alef variants, final yaa, taa marbuta and diacritics, and a leading `ال` is stripped from words longer than four letters (`lib/retrieval.ts`).
- **Typing stays local.** Substring matching answers as the person types; embeddings are consulted only on a submitted query, after an explicit per-space opt-in that names the provider and estimates what leaves the device (`README.md`, `components/SemanticSettings.tsx`).
- **Every number has a corpus.** `docs/query-corpus.json`, `docs/tag-corpus.json`, `docs/link-corpus.json`, `docs/semantic-eval-corpus.json` carry expected results and are run by `lib/query-corpus.test.ts`, `lib/retrieval-bench.test.ts`, `lib/semantic-eval.test.ts`, with `scripts/semantic-eval.py` for the provider-side evaluation. A ranking change that lowers a score fails a test rather than being noticed later.

## 2. What runs today, on the server

`GET /api/v1/workspaces/{id}/search?q=` over `to_tsvector('simple', title || ' ' || body)` with a GIN index, ranked with `ts_rank_cd`, with saved searches on top. `scripts/bench_search.py` seeds 10,000 notes and times the same function the endpoint uses; CI publishes the result as a `search-latency` annotation on every push. There is no vector column, no `chunks` table, and no migration creates the pgvector extension, although the Postgres image in Compose and CI carries it.

## 3. Target: hybrid retrieval

```
query -> understanding (operators, intent, entity hints)
      -> three candidate lists in parallel:
           (a) Postgres FTS        ts_rank_cd over title and body
           (b) pgvector            cosine over chunk embeddings, HNSW index
           (c) graph expansion     notes sharing an entity with a matched note, one hop
      -> filter (workspace, deleted, date range, tags, folders, privacy class)
      -> fuse (reciprocal rank fusion, k=60, the same constant the app already uses)
      -> rerank (optional cross-encoder or provider rerank on the top 30 chunks)
      -> assemble (dedupe by note, keep chunk order, fit the token budget, keep heading paths)
      -> answer with [n] citations mapped back to note and heading
```

Fusion before reranking is deliberate: it keeps the cheap signals in play and stops one bad list from dominating. The k=60 constant is not a new choice; it is the value `lib/retrieval.ts` already ships, so the two pipelines can be compared on the same arithmetic.

## 4. Chunks

A chunk is a block range with a heading path, produced by the same block splitter the editor uses (`lib/blocks.ts` semantics, ported to Python for the server), not by a fixed character window. Fixed windows cut sentences and lose the heading a passage belongs to, which is exactly the thing a citation needs.

```
chunks(id, workspace_id, note_id, start_offset, end_offset, heading_path text[],
       text, token_count, generation text, created_at)
embeddings(chunk_id, model, dimensions, vector vector(1536), generation text)
```

`generation` is how a re-embed with a new model rolls out without mixing vectors from two models in one index: a search reads only the current generation, and a note whose chunks lack it is reported as `partial` rather than silently missing.

## 5. Evaluation

| Metric | Where | Gate |
| --- | --- | --- |
| precision@5, recall@10, MRR, nDCG@10 | fixed query sets with expected note ids | a drop fails CI |
| citation coverage | share of answer claims with a resolvable citation | 100% or the answer is rejected |
| groundedness | share of claims supported by a cited chunk | measured on a labelled sample per release |
| latency p50, p95 | `bench_search.py` on 10k notes | published per push; a regression over 20% fails |
| Arabic parity | a query set in Arabic, expected ids | part of the same gate |

The sets live next to the corpora that already exist and grow by adding cases, never by loosening expectations.

## 6. Failure behaviour

| Situation | Behaviour |
| --- | --- |
| A note has no embeddings (new, provider down) | it still competes through FTS and graph; the result says `partial: true` and the UI shows "partly indexed" |
| Embedding provider is down | search degrades to FTS and says so; it does not fail |
| A chunk's generation is stale | excluded from vector search, counted as partial, queued for re-embedding |
| The answer has a citation that does not resolve | the answer is not shown; the run records a citation failure |

## 7. Interfaces

Two domain functions, no FastAPI types, so they are testable without HTTP: `search(mode, q, filters, limit)` returning the result shape in `MASTER_ARCHITECTURE.md` section 3.4, and `retrieve_for_answer(q, budget)` returning assembled chunks plus a citation map. The browser already implements the second one for its own corpus (`lib/answer.ts`); the server's version must produce the same shape or the app cannot switch between them.
