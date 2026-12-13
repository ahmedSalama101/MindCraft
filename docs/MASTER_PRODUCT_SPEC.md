# MindCraft Master Product Spec

Status: v1.0 (2026-12-11), mission MC-ARCH-001. Audited commit `183216f`. Replaces `PRD.md` as the product reference; `PRD.md` stays as the Phase 1 record it was written to be.
Verdicts use the labels in `MASTER_ARCHITECTURE.md`. Evidence for each is in `ARCHITECTURE_GAP_ANALYSIS.md`.

## 1. What the product is

An open-source, local-first knowledge workspace that becomes a personal AI operating system: your notes, what you have saved, what you are working on, and a set of agents that can act on all of it, with the person holding the keys.

Three promises, in this order, because breaking a lower one is a bug and breaking a higher one is a betrayal:

1. **Nothing is lost.** A note that looks saved is saved. An import either lands whole or changes nothing. A conflict produces two copies, never one.
2. **Nothing leaves without the person choosing it.** Local-only is the default state of the product, not a mode. Every byte sent to a model is visible before it goes, and the provider is the one the person picked.
3. **It gets smarter about the person's own material.** Search finds the right passage, memory remembers the durable facts with their sources, agents do the errands.

## 2. Who it is for

Today: one owner, Ahmed, building it as his portfolio project, on an Android phone with Chrome, in Arabic and English, with no laptop. That constraint shapes the product: thumb-reachable controls, a 342x160 writing island, RTL as a first-class case, no desktop-only affordances, and a single-file backup because restoring on a phone must be one tap.

Tomorrow: anyone who wants an Obsidian-shaped tool that also thinks, and who will not hand their notes to a vendor to get it. Apache-2.0, self-hostable, own API keys.

## 3. Surfaces that exist

| Surface | What the person does there | State |
| --- | --- | --- |
| Writing | Markdown editor on CodeMirror 6, live preview, slash menu (24 entries), writing island, RTL-aware | EXISTS (`components/Editor.tsx`, `lib/editor/`) |
| Reading | GFM render through one sanitizer: tables, tasks, callouts, frontmatter properties, footnotes, highlight, block references, math, mermaid diagrams, transclusion | EXISTS (`lib/markdown.ts`, ADR-0021/0022/0026/0027) |
| Organising | Nested folders, tags with counts, favourites, properties panel, duplicates panel, trash with revisions | EXISTS |
| Finding | Search with `tag:`, `path:`, quoted phrases, ranked passages, optional semantic search per space, command palette | EXISTS (`lib/search.ts`, `lib/retrieval.ts`, `lib/semantic.ts`) |
| Linking | `[[wiki links]]` with autocomplete, backlinks, unlinked mentions, graph with filters and a local-graph depth control | EXISTS (`lib/links.ts`, `lib/hidden-links.ts`, `components/Graph.tsx`) |
| Capturing | Quick capture, daily note, bookmark that keeps the page text as well as the link, `.md` import | EXISTS (`lib/bookmark-note.ts`, `lib/page-read.ts`) |
| Asking | Ask your notes with citations, draft, summarise, tasks, related notes, weekly review, tags, duplicates, translate, selection actions, hidden links | EXISTS (`components/AIPanel.tsx`, `lib/ai.ts`, `lib/answer.ts`) |
| Protecting | Backup v4 with attachment bytes and history, all-or-nothing import gate, erase-this-device, persistence-failure banner | EXISTS (`lib/backup.ts`, `lib/import-check.ts`, `lib/rescue.ts`) |
| Settings | Theme, accent, type scale, line width, editor behaviour, hotkeys, features, AI provider and key, semantic index per space | EXISTS (`lib/settings.ts`, settings schema 8) |
| Spaces | Several notebooks on one device, switched from the shell | EXISTS (`lib/spaces.ts`, ADR-0024) |

## 4. Capability map for the target product

The mission's thirteen domains, stated as what a person gets, with the phase that delivers it (`DEVELOPMENT_ROADMAP.md`).

| Person-facing outcome | Domain | Phase | State |
| --- | --- | --- | --- |
| My notes are the same on my phone and anywhere else | Knowledge Core + sync | 1 | PLANNED (ADR-0007 criteria 1 to 5) |
| An account, and my notes on the server, without losing offline | Identity + Workspaces | 1 | BACKEND ONLY, unused by the app |
| Search that finds the passage even when I forgot the words | Retrieval | 1, 3 | PARTIAL: word ranking and per-space embeddings in the browser; server hybrid search returns 400 |
| It remembers what matters about my work, and shows me where it learned it | Memory | 3 | PLANNED |
| It knows how my projects, people and notes connect | Knowledge Graph | 3 | PARTIAL: note link graph EXISTS, concept graph PLANNED |
| Agents that research, tidy and draft while I do something else | Multi-Agent Runtime + Mission Control | 4 | PLANNED |
| My other tools can read and write my workspace safely | MCP | 4 | PLANNED |
| Other people's assistants can hand me work | A2A | 6 | PLANNED |
| I can see what the system did and why, and stop it | Observability + Governance | 4, 5 | PARTIAL: server audit log EXISTS, nothing to observe yet |
| Bookmarks that come back with the page, not just the link | Bookmark & Recall | 2 | PARTIAL: page text on capture EXISTS, no recall surface |
| A project knows its own state and its next step | Project Intelligence | 5 | PLANNED |

## 5. Definition of done for any feature

A feature is done when all of these are true, which is the bar `docs/TESTING.md` and the owner's engineering rules already set:

1. Acceptance criteria written before the code, met in a test.
2. Unit test for the logic, and an end-to-end spec for anything a person touches, asserting stored state rather than the screen where the data is what matters (`e2e/README.md` says why).
3. Local-only behaviour unchanged when the feature needs a server; the feature is behind a flag that is off by default until proven.
4. No new path that can write over data the app failed to read, and no new destructive action without a confirmation and a rollback.
5. A migration with a downgrade, and a backup that still restores.
6. The document that describes it updated in the same change, including the verdict label.

## 6. Non-goals

- Real-time collaborative editing. Sharing is a Phase 6 question at the earliest, and multi-writer sync is not on the roadmap.
- A plugin marketplace before the command layer and the settings schema can carry one.
- Canvas and freeform boards.
- Mobile native apps. The PWA is the product.
- Any feature whose value depends on the model being right without showing its sources.

## 7. How the product is judged

| Question | Measure |
| --- | --- |
| Does it lose data? | Zero data-loss defects in the e2e suite; import and restore are all-or-nothing and tested |
| Is it fast enough to trust? | Typing and search latency budgets already enforced by `scripts/metrics.mjs` and the `search-perf` / `graph-perf` specs |
| Is the retrieval good? | Fixed corpora in `docs/query-corpus.json`, `docs/semantic-eval-corpus.json`, `docs/link-corpus.json`, `docs/tag-corpus.json` with expected ids, run by `lib/retrieval-bench.test.ts` and `scripts/semantic-eval.py` |
| Does it leak? | Every AI path states what left the device (`ANSWER_LIMITS` in `lib/answer.ts`); a test asserts the limits |
| Can a stranger run it? | `docker compose up` reaches `/api/v1/ready` and serves a note; CI proves it on every push |
