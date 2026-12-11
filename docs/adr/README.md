# Architecture decision records

One file per decision, named `NNNN-short-title.md`. `services/api/tests/test_doc_truth.py` reads this
index and fails when a document or a code comment references an ADR number that is neither a file
here nor a row below, so a dangling reference cannot survive a push.

Status vocabulary:

- **accepted**: decided, and the code follows it.
- **accepted (amendment)**: decided, then narrowed or corrected by a later record; the file says which.
- **proposed**: written, not decided. The decision is the owner's and the file ends with the question.
- **reserved**: a decision the plan depends on, not yet written. The number is held so references to it
  do not collide with a future record.
- **missing**: referenced by a document or a code comment, and no record was ever written on `main`.
  The decision exists in an unmerged branch or only in the author's head. This is a defect to fix, not
  a category to live in; each row says where the reasoning currently lives.

| # | Title | Status | Where it lives |
| --- | --- | --- | --- |
| 0001 | Modular monolith, one deployable API | accepted | `0001-modular-monolith.md` |
| 0002 | Apache-2.0 | accepted | `0002-license.md` |
| 0003 | Postgres as the store, pgvector for vectors | accepted | `0003-postgres-pgvector.md` |
| 0004 | Explicit sync, no silent merge | accepted | `0004-explicit-sync.md` |
| 0005 | FastAPI and SQLAlchemy for the API | accepted | `0005-fastapi-sqlalchemy.md` |
| 0006 | The PWA stands alone | accepted | `0006-pwa-stands-alone.md` |
| 0007 | The PWA connects to the backend | accepted | `0007-connect-backend.md` |
| 0008 | Canonical document model, Markdown as its projection | missing | Referenced by ADR-0022 and `lib/blocks.ts`; the work is on branch `feat/canonical-document-model` (PR #24), unmerged and conflicting with `main` |
| 0009 | The sync gate: what must hold before devices sync | missing | Referenced by ADR-0012 amendment 1; its conditions are restated in ADR-0007 and ADR-0030 |
| 0010 | One grammar per rule | missing | Referenced by ADR-0022 and ADR-0026; the rule is visible in `lib/links.ts` being the only link scanner |
| 0011 | Data-safety invariants for stored records | missing | Referenced by ADR-0012 amendment 1 (invariants 3, 4, 9, 10); the invariants are enforced in `lib/notes.ts` and `lib/settings.ts` without a record |
| 0012 | Local persistence and the stores table | accepted (amendment) | `0012-amendment-1-settings-store.md` only; the base record was never written |
| 0013 | The pending-operation queue: storage, format, retry | missing | Referenced by `lib/commands/queue.ts` and `lib/commands/types.ts`, which leave the seam empty until it lands |
| 0014 | The dispatcher and the single undo history | missing | Referenced by `lib/commands/*`, ADR-0012 amendment 1 and ADR-0021; the behaviour is in `lib/commands/registry.ts` and `lib/editor/undo-routing.ts` |
| 0017 | Where per-note display fields live | reserved | Referenced by ADR-0012 amendment 1 as a proposal |
| 0018 | Where per-workspace view fields live | reserved | Referenced by ADR-0012 amendment 1 as a proposal |
| 0019 | The renderer's source-offset contract | missing | Referenced by ADR-0021, ADR-0022 and ADR-0026; the contract is in `lib/blocks.ts` and `lib/editor/marker-ranges.ts` |
| 0020 | The token layer and the size metrics | missing | Referenced by ADR-0021, ADR-0024 and ADR-0027; the metrics are in `scripts/metrics.mjs` and `metrics.baseline.json` |
| 0021 | Live preview and the block renderer | accepted | `0021-live-preview.md` |
| 0022 | Transclusion is a link the renderer expands | accepted | `0022-transclusion.md` |
| 0023 | Regex find and replace | accepted | `0023-regex-find.md` |
| 0024 | Spaces: several notebooks on one device | accepted | `0024-spaces.md`, `0024-spaces-plan.md` |
| 0025 | The accent family | accepted | `0025-accent-family.md` |
| 0026 | Obsidian-parity renderer | accepted | `0026-obsidian-parity-renderer.md` |
| 0027 | Mermaid diagrams | accepted | `0027-mermaid-diagrams.md` |
| 0028 | Undo is owned by the note body | accepted | `0028-undo-ownership-in-the-note-body.md` |
| 0029 | Motion | accepted | `0029-motion.md` |
| 0030 | The sync contract: envelope, ordering, conflict, status codes | accepted | `0030-sync-contract.md` |
| 0031 | A clip keeps the page's pictures, through one proxy | accepted | `0031-clip-pictures.md` |
| 0032 | The agent execution runtime | reserved | Named in `AGENT_ARCHITECTURE.md` section 1 |
| 0033 | Fine-grained scopes for tokens, agents and MCP clients | accepted | `0033-fine-grained-scopes.md` |
| 0034 | Job execution: in-process claim loop or a worker process | reserved | Named in `MASTER_ARCHITECTURE.md` section 7 |
| 0035 | A2A trust: which peers, and what they may do unattended | reserved | Named in `A2A_INTEGRATION.md` section 5 |
| 0036 | The lists draw a window, not the notebook | accepted | `0036-virtualised-lists.md` |
| 0037 | Who owns the embeddings, and where the key lives | accepted | `0037-embedding-key-ownership.md` |

Numbers 0015 and 0016 are unused. They were reserved for records that were never written and never
referenced; leaving the gap is cheaper than renumbering accepted records that other files cite.
