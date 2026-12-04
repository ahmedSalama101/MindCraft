# ADR-0003: Postgres with pgvector for Phase 1 retrieval

- Status: accepted
- Date: 2026-12-04

## Decision

One database holds notes, chunks and vectors, so there is a single system to operate and back up. Qdrant stays an option if measured recall or latency at scale proves pgvector insufficient.

## Consequences

Enforced in code review and referenced from ARCHITECTURE.md. Revisit only with evidence from a real constraint, recorded here.
