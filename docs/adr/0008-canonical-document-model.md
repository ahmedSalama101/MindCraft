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

- `schemaVersion`: integer, `2` today (1 was the first draft of this shape). Every stored record carries it so a later shape can migrate
  rather than guess.
- `blocks`: an ordered list. Each block has an opaque `id`, a `type`, its exact Markdown source in
  `raw` (including the blank lines that preceded it, also kept separately in `lead`), and typed fields
  for its own kind: `heading{level,text,style,gap,closing,underline}`, `paragraph{text}`,
  `list{ordered,items[{indent,marker,gap,text,checked?,taskGap?}]}`,
  `code{fence,info,lang,code,close,indent}`, `table{header,align,rows,outerPipes,separator}`,
  `blockquote{text,lines[{prefix,text}]}`, `image{alt,src,title?}`, `rule{}`,
  `frontmatter{text}`, `raw{reason}`. The extra fields are the exact spacing and marker text the person
  typed; without them a structure render would normalise their file.
- `edited`: optional flag a block carries once someone changes its structured fields. It is what makes
  the structure the source of truth for that block and only that block.
- `source`: the exact text the document was parsed from.
- `tail`: whitespace after the last block.

Markdown is a projection of the document, not the document itself. `parseMarkdown(text): Document` and
`serializeMarkdown(doc, { from })` implement the two directions.

### Decisions that are settled here, not later

- **Block ids.** Derived from the block's own source: FNV-1a over the block body (the source without the
  blank lines in front of it), base 36, prefixed `b`. Two identical blocks in one document get the base
  id and then `-2`, `-3`. Consequences, stated plainly: parsing the same text twice gives the same ids,
  so a reload does not rename blocks and an edit to one block does not renumber the rest; two blocks
  with the same source text are told apart by their suffix, and that suffix is positional among
  duplicates only; a hash collision between two different bodies would need the same base id, and the
  duplicate suffix covers that case too. Ids are persisted beside the block, never inside Markdown.
  An edited block keeps the id it was parsed with; ids are assigned at parse time and are not
  recomputed from the new text on every keystroke.
- **Properties.** Each block type owns typed fields (above). There is no free-form property bag in this
  version; adding one is a schema change with a version bump, not an ad-hoc field.
- **Diffs.** Settled here: a diff is a list of per-block operations keyed by block id, not a line diff
  of the file. The operations are `insert` (an id the other side does not have), `update` (same id, a
  different body), `move` (same id, a different position) and `delete` (an id that is gone). The
  transport, ordering and conflict rule belong to the sync decision in ADR 0009; what this ADR settles
  is that block identity, not line position, is what a diff names.
- **Three serialization modes.** `from: "auto"` (the default) writes each block's own source back,
  except a block flagged `edited`, which is rebuilt from its structured fields. So an edit reaches the
  file and an untouched block keeps every byte. `from: "raw"` writes every block's source back: that is
  the byte-exact projection. `from: "structure"` rebuilds every block from its fields and compares the
  result with the source it came from; a block whose structure does not reproduce its source falls back
  to that source, and `structureLosses(doc)` reports its id. Structure mode therefore never changes a
  byte and never claims a fidelity it does not have.
- **What proves the structure is real.** `structureLosses(doc)` must be empty for a fixture: that is the
  assertion that the typed fields carry the content, because nothing fell back to a string. The
  fixtures are split into lossless ones, where that list must be empty, and ones written in
  non-canonical spacing, where the test asserts the fallback happens and names the block. A byte
  comparison alone proves nothing, since the raw projection is available to both modes.
- **Failure behaviour.** `parseMarkdown` never throws and never drops text: unknown syntax becomes a
  `raw` block holding the original characters, and an internal parser failure returns the whole input as
  one raw block. The failure path is exercised by passing a parser that throws. `serializeMarkdown`
  throws `DocumentRenderError` when an edited block cannot be rendered rather than writing less than
  what the person wrote; in structure mode an unrenderable block falls back to its own source.

## Conversion rules

| Markdown | Block | Treatment |
| --- | --- | --- |
| `#` to `######` at line start | `heading` | supported, level, spacing and closing hashes kept |
| a line underlined with `===` or `---` | `heading` with `style: "setext"` | supported, underline kept |
| `---` front matter at the very start | `frontmatter` | supported, kept verbatim, not parsed as YAML |
| blank-line separated text | `paragraph` | supported, line breaks kept verbatim |
| `-`, `*`, `+`, `1.`, `1)` lines | `list` | supported, marker and indent kept |
| `- [ ]` / `- [x]` inside a list | `list` item with `checked` | supported |
| three-backtick or three-tilde fences | `code` | supported, fence, info string, indentation, body and closing fence kept verbatim; an unclosed fence is recorded as unclosed |
| pipe table with a separator row | `table` | supported, header, alignment and rows kept; escaped pipes stay in their cell; a table written without outer pipes stays without them |
| lines starting with `>` | `blockquote` | supported, each line's own prefix kept |
| `![alt](src)` or `![alt](src "title")` alone on a line | `image` | supported, `attach:` sources and titles included |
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

Not decided here. The owner's decision that FastAPI is the official future backend and sync path, the
preconditions before sync may start, and the conflict rule live in ADR 0009 so that this ADR is about
the document shape only.

## References

- `lib/document/types.ts`, `lib/document/parse.ts`, `lib/document/serialize.ts`, `lib/document/fixtures.ts`
- `lib/document/roundtrip.test.ts` (118 tests: byte round trip in both modes, per-fixture fidelity via
  `structureLosses`, element inventory, block identity, edit propagation, parser-failure path, Arabic,
  RTL and bidi fixtures, unsupported syntax)
- Gap audit 5.3, 5.4, 6.3; editor spec 1.5, 3, 22.2, 22.3, 22.4
