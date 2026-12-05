# 0009. FastAPI as the backend and sync path, and how a sync diff is shaped

- **Status:** Proposed, awaiting owner review (A2)
- **Date:** 2026-12-05
- **Supersedes:** nothing. Extends 0004 (explicit sync) and 0005 (FastAPI + SQLAlchemy). Moved out of
  ADR 0008 so that 0008 is about the document shape only.

## Context

ADR 0008 introduced a structured document model and, in its first draft, also carried the backend
decision. Two decisions in one record made the document model look like it depended on a sync engine it
does not have. The owner's decision on the backend stands on its own and is recorded here.

## Decision

**FastAPI is the official future backend and the official cross-device sync path.** The target shape is
Next.js frontend, IndexedDB local storage, FastAPI, PostgreSQL as the central database, a sync engine
that reconciles changes and conflicts, and MCP against the official service layer later.

Adopting FastAPI does not mean wiring the client to it now. **Sync does not start** before three things
are true: the canonical data model is unified, tag and link rules are agreed between client and server,
and client/server compatibility is verified. Until then the client stays local-first and the server
keeps the `notes`, `properties`, `tags`, `links` and revision fields it already has. Any decision that
touches the document shape must stay compatible with those server fields, so unifying the two models
does not become its own project later.

### The diff decision, settled

A sync diff is a list of per-block operations keyed by block id, never a line diff of the Markdown file.
Block ids are content-derived and stable across parses (ADR 0008), which is what makes the operations
meaningful.

- **Operations:** `insert` (an id the peer does not have), `update` (same id, different body), `move`
  (same id, different position among siblings), `delete` (an id the peer has and this side does not).
- **Unit:** one block. A note's metadata (title, folder, updated time) travels beside the block list, not
  as a block.
- **Conflict rule:** last write wins per block, by the client's `updated` timestamp, and the losing
  version is kept as a revision on the server rather than discarded. Two people editing different
  blocks of the same note therefore both keep their work; two people editing the same block keep the
  later one, with the earlier one recoverable.
- **Ordering:** a block's position is its index in the document; `move` carries the new index. Insertions
  and moves are applied in the order the diff lists them, and the result is a document whose block
  order is the peer's.
- **What is not settled here:** transport, batching, authentication, retries and the server schema
  change. They are Phase 1B work and need their own record.

## Consequences

- Phase 1A does not depend on this decision: the document model, its tests and the editor work without a
  server.
- The client keeps `content` as the stored shape until A3, so the server fields stay compatible.
- A line-based diff is ruled out, which is the point: line diffs cannot survive a reformat and cannot be
  merged per block.

## References

- ADR 0004 (explicit sync), ADR 0005 (FastAPI + SQLAlchemy), ADR 0008 (canonical document model)
- Gap audit 5.3, 5.4, 6.3
