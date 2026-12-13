# Knowledge Graph

Status: v1.0 (2026-12-11), mission MC-ARCH-001. Two graphs, and they are at different stages. The **note link graph** EXISTS in the app and is verified by its own specs. The **concept graph** is PLANNED: no `entities`, `relationships`, `mentions` or `evidence` table is migrated.

## 1. Two graphs, one view

| Graph | Nodes | Edges | State |
| --- | --- | --- | --- |
| Note graph | notes | `[[wiki links]]`, resolved by title | EXISTS (`lib/graph.ts`, `lib/graph-d3.ts`, `components/Graph.tsx`) |
| Concept graph | entities (person, organisation, project, technology, concept, event, place, document) | typed, directional, evidenced relationships | PLANNED |

The view shows the note graph by default and overlays the concept graph only when the person asks. Mixing them silently would make both untrustworthy: one is what the person wrote, the other is what a model inferred.

## 2. The note graph that exists

- Edges come from `linkTargets` (`lib/links.ts`), resolved by normalised title; `[[Note|alias]]` and `[[Note#Heading]]` both resolve, the second to a section.
- Layout is a hand-written force simulation with a spatial grid for repulsion, neighbour and scan caps per node, and a settle test that reports maximum speed so the caller stops asking for frames (`lib/graph.ts`).
- A second solver reproduces d3-force's arithmetic and is compared against the first by a measurement test (`lib/graph-d3.ts`, `lib/graph-d3.test.ts`), so the layout switch in settings is a real choice, not a re-skin.
- Rendering is canvas, with colour groups, a pause that freezes drift, filters by title, folder, tag and orphans, and a local graph with a depth slider.
- Bounds that keep it honest: node and edge caps, a `graph-perf` spec, and `metrics.baseline.json` for the numbers.

None of this changes in any phase. The mission's instruction to preserve the graph and its verified visual improvements is a constraint on this document, not a goal of it.

## 3. The concept graph, designed

### 3.1 Tables

```
entities(id, workspace_id, type, canonical_name, aliases text[], merged_into uuid null,
         created_by, confidence, created_at, deleted_at)
mentions(entity_id, note_id, quote text, start_offset int, heading_path text[], extracted_by)
relationships(id, workspace_id, from_entity, to_entity, type, confidence,
              valid_from, valid_to, extracted_by, created_at)
evidence(relationship_id, note_id, quote text, heading_path text[])
```

`links` already exists on the server and stays the note-to-note table; the concept graph is additive.

### 3.2 Resolution

Applied in order, stopping at the first hit: exact canonical name within the workspace; alias match; normalised name (case, diacritics, punctuation, Arabic letter variants, using the same normalisation as `lib/retrieval.ts`); then embedding similarity above a threshold, which produces a **suggestion only**. Merging two entities is an explicit act by a person, or by a Librarian proposal the person accepts. `merged_into` keeps the loser addressable, so a merge never rewrites history.

### 3.3 Relationships

`works_on`, `member_of`, `uses`, `depends_on`, `mentions`, `located_in`, `part_of`, `created`, `decided`, `blocked_by`. Each row carries confidence, `extracted_by` (`user` or `agent:graph`), an optional validity window, and at least one evidence row with a quote and the note it came from.

### 3.4 Guarantees

- An edge with no evidence is not stored. A person-created edge is allowed and marked `extracted_by = user`.
- A speculative edge is drawn dashed with its confidence, never as a fact.
- Deleting a note removes its mentions and evidence. An entity survives while another note still mentions it; it does not survive with zero mentions and no person-created relationship.
- Every graph answer names its sources. There is no "the graph says" without a note behind it.

## 4. Queries

| Query | Shape | Cap |
| --- | --- | --- |
| `entity_profile(id)` | mentions, relationships, notes, recent changes | 200 relationships |
| `neighbors(id, depth)` | traversal, breadth first | depth 3, 200 nodes |
| `graph(workspace, filters)` | nodes and edges for the view | 2,000 nodes, pre-laid-out above 300 |

The caps are the same discipline the note graph already uses; a graph view that tries to draw everything is a phone that stops responding.

## 5. Extraction pipeline

1. A note changes. A job row is written (`jobs`), not a thread.
2. The extractor proposes entities and relationships with quotes.
3. Proposals land in the proposal queue (`propose_entity`, `propose_relationship` in the tool registry) and are visible to the person as suggestions.
4. Accepted proposals become rows; rejected ones are remembered so the same suggestion is not repeated every night.
5. The note is marked indexed with the extractor version, so a better extractor can re-run without guessing which notes it already saw.

Until the concept graph exists, `lib/hidden-links.ts` already gives a useful slice of it: unlinked mentions of note titles, found locally, offered as links the person can accept. That is the same product behaviour at a fraction of the cost, and it is the honest starting point for Phase 3.

## 6. Preconditions

The four tables migrated; `graph:read` and `graph:propose` scopes; an extractor with a fixed evaluation set (precision on entities and relationships, measured on a hand-labelled sample of 50 notes); and a UI that shows a proposal as a proposal.
