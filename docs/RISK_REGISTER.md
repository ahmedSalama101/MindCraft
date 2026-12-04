# Technical Risk Register

Status: draft v0.1 (2026-12-04). Reviewed each phase. Likelihood and impact are Low, Medium, High.

| # | Risk | Likelihood | Impact | Mitigation | Status |
| --- | --- | --- | --- | --- | --- |
| R1 | Scope is enormous; the product stalls in half-built modules | High | High | Phase gates, MVP_SCOPE.md, no feature without tests, small increments | Open |
| R2 | The server path makes the phone app worse (slower, breaks offline) | Medium | High | The PWA must keep working with no server; the API is additive; regression test on every deploy | Open |
| R3 | Retrieval quality is poor, so AI answers are wrong or uncited | Medium | High | Hybrid retrieval, reranking, fixed evaluation set with precision and citation metrics, refuse to answer without sources | Open |
| R4 | Memory stores wrong facts and they propagate into answers | Medium | High | Provenance on every memory, review by default, confidence, supersession instead of overwrite, user can delete | Open |
| R5 | Prompt injection through imported content triggers unwanted actions | Medium | High | Content fenced as data, tool use requires explicit authorization, no model-driven permissions, audit | Open |
| R6 | Data loss on the device (browser storage cleared) | Medium | High | Backup with attachments, restore verified end to end, server backup documented | Mitigated in PWA, open for server |
| R7 | Cross-workspace data leak through a missed filter | Low | High | workspace_id on every query, service-layer scope, negative tests | Open |
| R8 | Provider API changes break AI features | Medium | Medium | Adapter layer, capability checks, graceful degradation, pinned model names per adapter | Partly mitigated (model retirement already hit once) |
| R9 | Cost of embeddings and chat on a large corpus | Medium | Medium | Local Ollama option, per-workspace budget, incremental embedding, chunk caps | Open |
| R10 | Postgres extensions unavailable on the user's host (pgvector) | Medium | Medium | Documented requirement, fallback to full-text only, docker image pins pgvector | Open |
| R11 | Migration to the server duplicates or loses notes | Medium | High | Import is additive and idempotent by note id, round-trip test compares content and hashes | Open |
| R12 | Single maintainer, bus factor | High | High | Documentation, ADRs, tests, reproducible environment | Open |
| R13 | License change confusion for early forks (MIT then Apache-2.0) | Low | Low | ADR-0002 records the change and the date; README states it plainly | Closed |
| R14 | Mobile browser limits (storage quota, background sync) | Medium | Medium | Export reminder, storage usage display, no reliance on background sync | Open |
| R15 | Over-engineering (queues, microservices) before product fit | Medium | Medium | Modular monolith, in-process jobs, ADR-0001 | Controlled |
