# ADR-0015: Editor modularization along the section 22 boundaries

- Status: proposed (the supervisor asked that it stay proposed while new work is frozen)
- Date: 2026-12-05
- Relates to: ADR-0008, 0009, 0012, 0013, 0014; EDITOR_SPEC section 22

## Context

Section 22 lists 14 boundaries to keep behind stable interfaces and says to avoid a large framework before the core editing workflow is validated. State of main as I read it on 2026-12-05 (line counts and imports, not a full audit):

- `components/App.tsx` is 445 lines and one component. By its imports and state it owns loading and saving the workspace, the one-time localStorage migration, backup and import, search, theme, attachments, the palette, the graph view, the AI config and the rename-with-link-rewrite logic. About 29 import, state and effect lines.
- `components/Editor.tsx` is 194 lines: a text area with a Markdown preview. It imports the Markdown renderer, `AIConfig` and `AssistSheet` directly, so the editor knows about AI configuration. There is no editor core, block rendering or command layer yet.
- `lib/*` already has a useful split: `notes.ts` (model and link helpers), `store.ts` (IndexedDB), `search.ts`, `retrieval.ts`, `ai.ts`, `attachments.ts`, `backup.ts`, `migrate.ts`, `markdown.ts`, `tags.ts`. These are the seeds of the adapters. `ai.ts` imports `store.ts` for its key document, and `notes.ts` is where link parsing is duplicated (ADR-0010 addendum).

The question is how to get from this to the 14 boundaries without a large rewrite, and in what order.

## Options considered

1. Rewrite the editor on a framework such as ProseMirror, Tiptap or Lexical first. Rejected for now: section 22 says not to introduce a large framework before the core workflow is validated, the block model of ADR-0008 is not stored yet, and a framework chosen first would shape the model instead of the reverse.
2. Leave `App.tsx` as is and add features. Rejected: every feature would add to one component and to direct store calls, which makes ADR-0014's single dispatcher and ADR-0012's adapter unenforceable.
3. Extract the boundaries one at a time behind interfaces, in dependency order, with behaviour unchanged at each step. Chosen.

## Decision

- The target is an interface per boundary, defined in TypeScript, in `lib/<boundary>/index.ts`. A component or another module may import only that index, never the implementation files behind it. Enforced by a lint rule for restricted import paths and by review.
- The 14 boundaries and where each starts from today:

| # | Boundary | Starts from | First step |
| --- | --- | --- | --- |
| 8 | Persistence adapter | `lib/store.ts`, `migrate.ts`, parts of `App.tsx` | ADR-0012 and ADR-0014 paths 1 to 6 |
| 6 | Command and shortcut system | none (palette is a list in `App.tsx`) | ADR-0014 dispatcher |
| 2, 3 | Canonical document model and block model | `Note.content` string | ADR-0008 |
| 4 | Markdown parser and serializer | `lib/markdown.ts` renders only | ADR-0008 `parseMarkdown` and `serializeMarkdown` |
| 5 | Rich-text renderer | `lib/markdown.ts` | split render from parse once 4 exists |
| 9 | Attachment manager | `lib/attachments.ts` | wrap behind the interface, keep behaviour |
| 10 | Search adapter | `lib/search.ts` | wrap |
| 11 | Knowledge graph adapter | `Graph.tsx`, `extractLinks`, `retrieval.ts` | one link module (ADR-0010 addendum) |
| 12 | AI adapter | `lib/ai.ts` | wrap, remove `AIConfig` from the editor's props |
| 13 | Sync adapter | none | gated by ADR-0009, an empty interface only |
| 14 | Collaboration adapter | none | interface stub, future |
| 7 | Extension system | none | not before the command registry has run in production |
| 1 | Editor core | `components/Editor.tsx` | last, after 2 to 4 and 6 exist |

- Order, each step its own PR with behaviour unchanged and tests passing before and after (a refactor changes structure and nothing a user can see):
  1. Safety first: ADR-0014 persist gate, revision check, quarantine, import and erase fixes, and the D9 export. These are the Phase 1A work and sit before any restructuring.
  2. One link module and one tag module on the client (ADR-0010), read by every consumer, with the shared fixtures.
  3. The persistence adapter (ADR-0012) behind `lib/persistence`. `App.tsx` stops calling `readDoc`, `writeDoc`, `clearDocs` directly.
  4. The command dispatcher (ADR-0014), starting from the inventory of mutation paths, one path per PR.
  5. Split `App.tsx` into a shell plus feature modules (notes list, search, graph, settings and backup, AI), each receiving its dependencies through interfaces. State that is shared lives in one store module, not in props passed through the shell.
  6. Wrap attachments, search, graph and AI behind their interfaces.
  7. The document model and Markdown parser, then the editor core on top of them (ADR-0008).
- Rules for every extraction PR: no behaviour change, no new dependency, no data migration, the interface and its fake (an in-memory implementation for tests) land in the same PR, and the PR names which boundary it moves. The review checks the import paths, duplicated logic, and whether the editor still knows about a backend or about AI configuration.
- The editor never imports a backend client, IndexedDB or the AI key. It talks to the dispatcher, the document model and read interfaces.
- No framework decision is made here. When the editor core step is reached, the choice of an editing library is a separate ADR, written with a spike against the block model and the requirements of the spec (RTL, mobile keyboards, IME composition), because those, and not preference, decide it.

## Consequences

- The structure improves without a rewrite, and every step can ship alone and be reverted alone.
- `App.tsx` shrinks gradually. Until step 5 it remains a large component, and reviewers should not accept new responsibilities added to it.
- The duplicated link parser is fixed as part of step 2, which also closes the code-span inconsistency in backlinks and the graph.
- The cost is time. Several PRs produce no visible feature. That is deliberate and should be said to the owner plainly.

## What this does not decide

- Which editing library, if any (separate ADR with a spike).
- The extension API (section 18).
- Mobile keyboard, IME and RTL behaviour of the editor core.
- State management library for the shared store (none is chosen, only that it is one module).
- Timing: nothing here is authorised while new work is frozen.
