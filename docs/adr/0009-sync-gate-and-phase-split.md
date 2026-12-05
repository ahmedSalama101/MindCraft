# ADR-0009: Sync gate and the Phase 1A / 1B split

- Status: accepted (owner's delegate, 2026-12-05)
- Date: 2026-12-05
- Relates to: ADR-0004, ADR-0005, ADR-0006, ADR-0007, ADR-0008

## Context

ADR-0007 sets criteria for connecting the PWA to the backend (account, second device, conflict handling, offline). It does not say what must be true of the data before any sync runs. Today the client and server each have their own idea of a note, a tag and a link. Sync between two models that disagree would change user writing silently, which ADR-0004 forbids. The editor specification (sections 15 and 22) also requires persistence and sync to stay replaceable behind adapters.

## Options considered

1. Build sync now and reconcile the models along the way. Fastest to a demo. Rejected: the first mismatch (a tag or link parsed differently on each side) corrupts or drops user data, and a later fix needs a data migration across devices.
2. Unify the models first, then build sync, with a compatibility check as the entry gate. Slower to a demo. Chosen.
3. Server-authoritative model with the client as a thin cache. Rejected: it breaks ADR-0006 and the local-first rule.

## Decision

- FastAPI is the official future backend and the sync path. The client stays local-first: every feature that works offline keeps working with no server.
- No sync code ships, even behind a flag, until all of these hold and are verified in CI:
  1. The canonical document model (ADR-0008) is accepted and implemented on both sides.
  2. One tag rule and one link rule (ADR-0010) are implemented on both sides and pass the same shared fixture set.
  3. Client and server round-trip the shared fixtures: client to server to client yields byte-identical canonical documents, including unicode, empty and oversized notes.
  4. Data-safety invariants (ADR-0011) are in place: backup/export before any migration, soft delete, no overwrite on conflict.
- The fixture source of truth is the single directory `fixtures/tags-links/` (and `fixtures/document/` for the canonical model). Client and server tests read those files in place. Copies are not allowed, and CI fails if either side does not run every file in the directory.
- Phase 1A is data safety plus the canonical model: ADR-0008, 0010 and 0011, the shared fixtures, and the compatibility check. No new editing features.
- Phase 1B is persistence, the pending-operation queue, the command registry, undo/redo and editor modularization (ADR-0012 to 0015). The queue is designed to be sync-ready but does not sync.
- Conflicts, when sync arrives, follow ADR-0004: detect by revision, keep both copies, never overwrite.

## Consequences

- Sync is later than ADR-0007's first-step wording suggests. ADR-0007 should reference this gate. Its API host section needs a separate amendment (host now chosen: Render for the API, Neon for Postgres, S3 for object storage, Vercel for the frontend).
- The shared fixtures become a contract. Changing a tag or link rule means changing the fixtures and the document-model version together.
- Owner of the rule: the Architect blocks any PR that adds sync calls before the gate passes. The supervisor makes sure that block is respected, and only the owner can waive it, in writing, by amending this ADR.

## What this does not decide

- The sync protocol itself (operation log vs state-based), which is a later ADR.
- The local storage engine (ADR-0012) or queue format (ADR-0013).
- The API hosting choice and its cost limits.
- The fixture file format for documents beyond the directory location. ADR-0010 owns the tags and links format.
