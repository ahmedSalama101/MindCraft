# 0008. A structured document model, with Markdown as its projection

- **Status:** Proposed, awaiting owner review (A2)
- **Date:** 2026-12-05
- **Supersedes:** nothing. Extends 0004 (explicit sync) and 0005 (FastAPI + SQLAlchemy).

## Context

A note is one string today: `Note.content`, Markdown, stored in IndexedDB as part of the whole-account
snapshot. That is why the editor can only render and rewrite text. It has no stable block identity, no
typed properties, no way to address a paragraph, and every future feature (block references, precise
diffs, block-level sync, a command layer) would have to re-parse text and guess.

The gap audit (section 5.3) put three options on the table: keep the string and add a derived index,
make a structured block document the model with Markdown as a projection, or keep Markdown and smuggle
block definitions in comments. The third pollutes files and breaks clean export. The first defers the
problem and makes every later feature a fragile text analysis. The audit recommends the second, and the
editor spec assumes it (1.5, 3, 22.2, 22.3).

The cost of the second option is highest later: there is no editor framework in the project yet, so the
model can be introduced without rewriting an editor that does not exist.

## Decision

A note is a `Document`:

- `schemaVersion`: integer, `1` today. Every stored record carries it so a later shape can migrate
  rather than guess.
- `blocks`: an ordered list. Each block has an opaque `id`, a `type`, its exact Markdown source in
  `raw` (including the blank lines that preceded it, also kept separately in `lead`), and typed fields
  for its own kind: `heading{level,text}`, `paragraph{text}`,
  `list{ordered,items[{indent,marker,text,checked?}]}`, `code{fence,lang,code}`,
  `table{header,align,rows}`, `blockquote{text}`, `image{alt,src}`, `rule{}`, `raw{reason}`.
- `source`: the exact text the document was parsed from.
- `tail`: whitespace after the last block.

Markdown is a projection of the document, not the document itself. `parseMarkdown(text): Document` and
`serializeMarkdown(doc, { from })` implement the two directions.

### Decisions that are settled here, not later

- **Block ids.** Opaque strings (`blk-1`, `blk-2`, ...) assigned at parse time in document order. They
  are stable for the life of the document, are never reused for a different block, and are persisted
  beside the block, never inside Markdown. Consequence, stated plainly: a document that is serialized to
  Markdown and parsed again gets fresh ids. Identity lives in the stored document, not in the text file.
- **Properties.** Each block type owns typed fields (above). There is no free-form property bag in this
  version; adding one is a schema change with a version bump, not an ad-hoc field.
- **Diffs.** Out of scope for this ADR. The model makes them possible later because blocks are
  addressable by id and each block carries its own source.
- **Two serialization modes.** `from: "raw"` (default) writes each block's own source back, so
  parse then serialize is byte exact. `from: "structure"` rebuilds each block from its typed fields.
  Both are tested against the same golden fixtures, which is what proves the structure carries the
  content and is not a wrapper around a string.
- **Failure behaviour.** `parseMarkdown` never throws and never drops text: unknown syntax becomes a
  `raw` block holding the original characters, and an internal parser failure returns the whole input as
  one raw block. `serializeMarkdown` returns the document's original `source` if any block fails to
  render. A conversion failure therefore cannot replace what a person wrote with partial content.

## Conversion rules

| Markdown | Block | Treatment |
| --- | --- | --- |
| `#` to `######` at line start | `heading` | supported, level kept |
| blank-line separated text | `paragraph` | supported, line breaks kept verbatim |
| `-`, `*`, `+`, `1.`, `1)` lines | `list` | supported, marker and indent kept |
| `- [ ]` / `- [x]` inside a list | `list` item with `checked` | supported |
| three-backtick or three-tilde fences | `code` | supported, fence, language and body kept verbatim |
| pipe table with a separator row | `table` | supported, header, alignment and rows kept |
| lines starting with `>` | `blockquote` | supported |
| `![alt](src)` alone on a line | `image` | supported, `attach:` sources included |
| `---`, `***`, `___` alone on a line | `rule` | supported |
| HTML block | `raw` | preserved verbatim, not interpreted |
| anything else the parser does not recognise | `raw` | preserved verbatim |
| inline syntax: bold, italic, strike, inline code, wiki links with aliases, tags | block text | stays inside the block's text, not modelled as separate nodes in this version, preserved exactly |

Inline syntax is deliberately left inside block text. Splitting it into inline nodes is a schema change
that would need its own fixtures; keeping it in `text` cannot lose it.

## Consequences

- New code paths must consume `Document`. Criterion: no new feature may treat `Note.content` as the
  source of truth after adoption. The editor keeps editing `content` until A3 moves storage to the
  document, and that is the only place allowed to do so.
- `Note.content` remains the stored shape for now. **No migration is executed by this ADR.** The audit's
  A3 task owns persistence; this ADR only fixes the shape it will persist.
- Storage cost: `raw` duplicates what the typed fields hold. Accepted, because the alternative is a
  conversion that can lose text, and the duplication is bounded by the note's own size.

## Migration plan (documented, not executed)

1. Land the model and its tests (this change). Storage untouched.
2. A3 adds a per-note record with `schemaVersion` and a `document` field beside `content`.
3. Migration reads each `Note.content`, parses it, and writes the document record. Before anything is
   removed, it reads the new record back, serializes it with `from: "raw"`, and compares it byte for
   byte with the original string. A mismatch leaves the old `content` in place and reports the note.
4. Only after every note passes does a later change stop writing `content`. Deleting the old field is a
   separate, reversible step with its own tests, and it does not happen in Phase 1.
5. Rollback at any point is "ignore the new records"; the old shape is still there and still readable.

## Sync and the backend

Recorded as the owner's decision: **FastAPI is the official future backend and the official
cross-device sync path.** The target shape is Next.js frontend, IndexedDB local storage, FastAPI,
PostgreSQL as the central database, a sync engine that reconciles changes and conflicts, and MCP
against the official service layer later.

Adopting FastAPI does not mean wiring the client to it now. **Sync does not start** before three things
are true: the canonical data model is unified, tag and link rules are agreed between client and server,
and client/server compatibility is verified. Until then the client stays local-first and the server
keeps the `notes`, `properties`, `tags`, `links` and revision fields it already has. Any decision that
touches the document shape must stay compatible with those server fields, so unifying the two models
does not become its own project later.

## References

- `lib/document/types.ts`, `lib/document/parse.ts`, `lib/document/serialize.ts`, `lib/document/fixtures.ts`
- `lib/document/roundtrip.test.ts` (42 tests: byte round trip, structure round trip, element inventory,
  Arabic and RTL, unsupported syntax, failure guarantee)
- Gap audit 5.3, 5.4, 6.3; editor spec 1.5, 3, 22.2, 22.3, 22.4
