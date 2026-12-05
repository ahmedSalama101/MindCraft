# Memory System

Status: draft v0.1 (2026-12-04). **[PLANNED]**. No memory store exists in the shipped app.

## Principle

Memory is a first-class domain with provenance, not a pile of embeddings. A memory says something about the world ("Ahmed is building MindCraft", "prefers Egyptian Arabic for messages"), knows where that came from, when it was true, and whether a human confirmed it.

## Types

| Kind | Meaning | Example |
| --- | --- | --- |
| episodic | a thing that happened | "On 2026-12-04 we shipped v0.7.0" |
| semantic | a stable fact | "MindCraft is licensed Apache-2.0" |
| procedural | how to do something | "Deploy is gh-pages force push from out/" |
| working | short-lived task context | "Current task: build backup export" |
| project | scoped to a project | "MindCraft Phase 1 ends with Docker Compose" |
| preference | how the user wants things | "No emdashes in written text" |
| temporal | time-bounded state | "On leave until 2026-12-10" |

## Lifecycle

1. Extraction proposes a memory with `created_by=ai`, confidence and sources.
2. Review: a proposal is not used for answers until a human accepts it. Confidence is recorded and shown, but it never substitutes for acceptance, and no workspace setting changes that (ADR-0011 invariant 8).
3. Consolidation: when two memories describe the same subject and compatible statements, they merge into one with a higher confidence, keeping both sources and a version history. Conflicting statements are not merged; both stay, the newer gets `valid_from` and the older gets `valid_to`.
4. Supersession: a newer statement closes the older one with `valid_to` and `superseded_by`. Nothing is deleted.
5. Expiry: `valid_to` in the past excludes a memory from retrieval unless the query asks for history.
6. Deletion: user delete is a soft delete, then purge.

## Retrieval and injection

- Candidate memories are selected by subject match, entity links and recency, then scored by importance, confidence and closeness to the query.
- A hard token budget caps injection (default 800 tokens). The rest of the corpus is never pasted into a prompt.
- Each injected memory carries its id so the answer can cite it, and the UI can show which memories shaped the answer.

## Governance

- Users can disable AI memory creation entirely.
- Every memory shows its sources and the run that produced it.
- Memory never overrides note content in an answer; on conflict, the answer says both and points at the sources.
- Agents and MCP tools can read memory only within their granted scope; writing memory through MCP requires an explicit scope and is audited.

## Tables

`memories`, `memory_versions`, `memory_sources` in DATABASE_SCHEMA.md sections 6. Version history is append-only.
