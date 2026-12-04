# Knowledge Graph

Status: draft v0.1 (2026-12-04). **[PLANNED]**. The PWA graph today is a note link graph rendered client-side. **[EXISTS]**

## Two graphs, one view

1. Note graph: notes as nodes, wiki links as edges. Exists now in the PWA.
2. Concept graph: entities and typed relationships extracted from notes, each backed by evidence.

The UI shows the note graph by default and overlays the concept graph when the user asks for it. Mixing them silently would make both untrustworthy.

## Entities

Types: person, organization, project, technology, concept, event, place, document.
Resolution rules, applied in order: exact name match within workspace, then alias match, then normalized name (case, diacritics, punctuation), then embedding similarity above a threshold as a suggestion only. Merging is explicit: the user merges two entities, one is kept and the other gets `merged_into`. No automatic destructive merge.

## Relationships

Typed and directional: works_on, member_of, uses, depends_on, mentions, located_in, part_of, created, decided.
Each row has confidence, `extracted_by`, optional valid_from and valid_to, and at least one evidence row with a quote and a note id.

## Guarantees

- An edge without evidence is not stored. A user-created edge is allowed but marked `extracted_by=user`.
- Speculative links are shown as dashed and labelled with confidence, never as facts.
- Deleting a note removes its mentions and evidence; entities survive if other notes still mention them.
- Graph answers always name their sources.

## Queries

- `entity_profile(id)`: mentions, relationships, notes, recent changes.
- `neighbors(id, depth)`: traversal with a node cap (default 200) to keep rendering bounded.
- `graph(workspace, filters)`: nodes and edges for the visual view, with degree limits.

## Performance

Node and edge counts are capped per request; the renderer gets a pre-laid-out payload for more than 300 nodes. Extraction runs in the background; the graph is marked stale for a note until its extraction job finishes.
