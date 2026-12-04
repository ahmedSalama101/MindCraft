# Retrieval Design

Status: draft v0.1 (2026-12-04). **[PLANNED]**. Today the PWA searches notes in the browser with substring and operator matching. **[EXISTS]**

## Goal

Answer "what do I know about X" with the right passages, not the most similar-looking ones, and always show where each answer came from.

## Pipeline

1. Query understanding: normalize, detect operators (`tag:`, `path:`, `before:`, `entity:`), classify intent (lookup, comparison, timeline, summarise).
2. Candidate retrieval, three sources in parallel:
   - Postgres full text (BM25-like ranking with `ts_rank_cd`) over title and body.
   - Vector similarity over chunks (pgvector, cosine, HNSW).
   - Graph expansion: notes mentioning the same entities, plus one hop of relationships.
3. Filtering: workspace, deleted, date range, tags, folders.
4. Fusion: reciprocal rank fusion of the three lists (k=60), so no single source dominates.
5. Reranking: cross-encoder or provider rerank on the top 30 chunks when a rerank model is configured.
6. Assembly: deduplicate by note, keep chunk order, fit a token budget (default 6k), keep `heading_path` for citations.
7. Generation: the model receives chunks as numbered sources and must cite `[n]`; a citation that does not map to a supplied source invalidates the answer.
8. Citation mapping: stored on the message so the UI can open the note at the right heading.

## Why hybrid

Vector search alone misses exact identifiers, code and names. Full text alone misses paraphrase. The graph catches the case where a note never repeats the words in the query but is connected through an entity. Fusion before reranking keeps the cheap signals in play.

## Evaluation

- Fixed query set per workspace, at least 50 queries with known correct notes.
- Metrics: precision@5, recall@10, MRR, nDCG@10, citation coverage, groundedness (share of answer claims supported by a cited chunk), latency p50 and p95.
- The set is versioned in `tests/evaluation/` with expected note ids, so a retrieval change that lowers scores fails CI.
- No subjective scoring as the only evidence. Human review only adds labels.

## Interfaces

`search(mode=fts|vector|hybrid, q, filters, limit)` returns ranked notes with snippets. `retrieve_for_answer(q, budget)` returns assembled chunks plus citation map. Both are domain functions with no FastAPI types, so they are testable without HTTP.

## Failure behaviour

If embeddings are missing for a note (new note, provider down), that note still participates through full text and graph. The UI shows a "partly indexed" badge rather than pretending the corpus is complete.
