# Memory System

Status: v1.0 (2026-12-11), mission MC-ARCH-001. **PLANNED**. No memory store exists in the app or the server: no `memories` table is migrated and no code writes one. What exists and is the foundation: per-note revision history (`lib/revisions.ts`), note properties in frontmatter (`lib/frontmatter.ts`), the local ranking pipeline that would retrieve memories (`lib/retrieval.ts`), and a server audit table that records who did what (`audit_logs`).

## 1. What a memory is

A memory is a statement the system can rely on later, with its source. Not a chunk of embedding space, not a summary nobody can trace. "MindCraft uses Apache-2.0" is a memory. "The paragraph about licensing scored 0.81" is not.

Every memory answers four questions on its own: what it says, where it came from, when it was true, and whether a person confirmed it.

## 2. Kinds

| Kind | Meaning | Example | Typical source |
| --- | --- | --- | --- |
| `episodic` | something that happened | "On 2026-12-04 the editor shipped a canonical block model" | a dated note, a changelog |
| `semantic` | a stable fact | "MindCraft is Apache-2.0" | a note that states it, the licence file |
| `procedural` | how a thing is done | "Deploys go through the Render auto-deploy on main" | a runbook note |
| `preference` | how the person wants things | "No em dashes in written text" | an explicit statement |
| `project` | scoped to a project | "Phase 1 ends with hybrid search behind a flag" | a project note |
| `temporal` | true for a window | "On leave until 2026-12-10" | a calendar-adjacent note |
| `working` | short-lived task context | "Current task: migrate 0009" | the agent runtime |

`working` memories expire by default within a day and never enter answers unless the question is about the current task.

## 3. Record

```
memories(
  id uuid pk, workspace_id uuid fk, kind text, subject text, statement text,
  confidence numeric, valid_from timestamptz, valid_to timestamptz,
  superseded_by uuid null, created_by text ('user' | 'agent:<name>' | 'import'),
  privacy text ('normal' | 'private'), deleted_at timestamptz null,
  revision int not null default 1, created_at, updated_at
)
memory_versions(memory_id fk, revision, statement, edited_by, edited_at)
memory_sources(memory_id fk, note_id fk, quote text, heading_path text[], created_at)
```

Three rules the schema enforces rather than documents:

- No memory without at least one source row. An insert with no source is a constraint violation, not a warning.
- Nothing is deleted by an update. A changed statement writes a `memory_versions` row; a replaced memory gets `valid_to` and `superseded_by`.
- `privacy = 'private'` keeps the memory out of any model prompt (data class C2 in `AGENT_GOVERNANCE.md`).

## 4. Lifecycle

1. **Extraction.** Mnemosyne proposes from a note or a conversation: statement, kind, subject, sources with quotes, confidence. It writes to the proposal queue (`propose_memory` in the tool registry), never to `memories`.
2. **Acceptance.** A proposal becomes used in answers when one of these holds: the person accepts it; it came from an explicit statement by the person at high confidence and the workspace policy allows auto-accept; or an import marks it. Default policy for a new workspace is manual acceptance, because a wrong memory silently corrupts every later answer.
3. **Consolidation.** Two memories about the same subject with compatible statements merge into one, keeping both source sets and a version row. Incompatible statements do not merge: both stay, the newer gets `valid_from`, the older gets `valid_to` and `superseded_by`.
4. **Supersession.** A newer statement closes the older one. Nothing disappears, so "what did I believe in November" stays answerable.
5. **Expiry.** `valid_to` in the past excludes the memory from retrieval unless the query asks for history.
6. **Deletion.** Person delete is a soft delete, then a purge that removes versions and sources. The audit row survives.

## 5. Retrieval and injection

Candidates come from three cheap signals before any model is involved: subject match against the query's entities and terms, graph proximity through shared entities, and recency inside the kind's expected horizon. They are ranked by the same reciprocal-rank-fusion machinery the note pipeline already uses (`lib/retrieval.ts`, k=60), so memory ranking and note ranking cannot drift apart in style.

Injection has a hard character budget, in the shape of `ANSWER_LIMITS` in `lib/answer.ts`: memories get their own line in the budget (proposed 1,200 characters), and the rest of the corpus is never pasted in. Each injected memory carries its id, so the answer can cite it and the panel can show which memories shaped the answer, exactly as it shows which notes were sent today.

On conflict between a memory and a note, the answer says both and points at each. A memory never overrides the person's own text.

## 6. Where it lives

- **Server:** the three tables above, owned by the Memory domain, read by the retrieval service, written only by the memory service.
- **Device:** in local-only mode a memory can exist without a server, stored in the `semantic`-style shape in IndexedDB with the same record fields. That is a later phase: the first implementation is server-side, behind a flag, and the app reads memories only when a server is configured. Local-only users keep the app they have.

## 7. Failure behaviour

| Situation | What happens |
| --- | --- |
| Extraction provider down | proposals are skipped; notes and answers are unaffected |
| A source note is deleted | the memory stays, its source row is marked orphaned, and the memory shows as "source gone" rather than silently keeping authority |
| Two contradictory high-confidence memories | both stay visible; the answer says they conflict and names both |
| Memory budget exceeded | memories are dropped whole, never truncated mid-sentence, and the answer notes that memory was not used |

## 8. Preconditions

`memories`, `memory_versions`, `memory_sources` migrated; the fine-grained `memory:*` scopes from ADR-0033; an acceptance surface in the app that a person can read in one screen; and a test set of at least 30 note-to-memory cases with expected accept and reject outcomes, in the shape of `docs/semantic-eval-corpus.json`.
