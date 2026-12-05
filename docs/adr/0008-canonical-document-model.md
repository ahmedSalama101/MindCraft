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

- **Block ids.** Opaque strings handed out in document order from the document's monotonic `nextId`
  (`b1`, `b2`, ...). They are persisted beside the block, never inside Markdown. The counter only ever
  increases, so an id is never reused for a different block, including after a block is deleted. How an
  id survives an edit is the next section, and it is the only place that assigns identity across a
  re-parse.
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

### Id continuity across an edit

The editor edits `Note.content` as text, so every edit is a re-parse, and a parse alone would hand out
fresh ids. Identity across an edit is therefore a separate pure function,
`reconcileDocument(oldDoc, newText) -> newDoc`, with no randomness and no judgement:

1. Parse `newText` into candidate blocks. Compare `raw` of each block, ignoring `lead`.
2. Exact matches first: the longest common subsequence of old and new blocks by (type, `raw`). Matched
   pairs keep the old id. If several maximum matchings exist, choose the lexicographically smallest list
   of matched pairs, comparing old indexes first (pair by pair, from the first pair) and only then new
   indexes. In plain terms: on a tie the oldest old block wins the match, never the latest, and a tie
   must not advance the old side past a block that could have matched.
3. Each gap between matched pairs (and before the first, after the last) holds the unmatched old and new
   blocks. Within a gap, take the longest common subsequence by `type` only. Those pairs are an edit in
   place and keep the old id. Ties: earliest old index, then earliest new index.
4. Every remaining new block gets a fresh id from `nextId`. Every remaining old block is retired. Because
   the counter only increases, a retired id is never handed out again.
5. Moves are not detected on their own: a moved block that changed is retired and gets a new id, and a
   moved block that is byte-identical matches in step 2 only if the relative order is preserved.
6. Split: the first piece keeps the id, the others are new. Merge: the first block's id is kept, the
   others are retired.
7. Identical duplicate blocks match in order, earliest first.
8. `parseMarkdown` of a fresh text, with no old document, assigns ids in document order from `nextId`.

Two worked examples, both required fixtures:

- Swap. Old blocks `[b1 "alpha", b2 "beta"]`, new text `"beta", "alpha"`. Step 2 finds one pair, and the
  smallest old index wins, so b1 matches the block that is now second. The block now first has no match
  in its gap and gets b3. b2 is retired. By position: `[b3, b1]`. Both ids do not survive a swap.
- Tie on identical blocks. Old `[a:b1, a:b2]`, new `[b, a]`. Step 2 matches one `a`, and old index 0 is
  smaller, so b1 keeps the id on the new `a`. b2 is retired and the new `b` is minted. By position:
  `[fresh, b1]`. A tie that advanced the old side would give b2, which is wrong.

The tie-break is checked exhaustively: `lib/document/reconcile.test.ts` carries an independent reference
that enumerates every maximum matching and takes the lexicographically smallest one, and compares it with
the implementation over every sequence pair up to length 4 over a two-letter alphabet (961 pairs).

The fixtures for this live in `fixtures/document/id-continuity/`, one file per case, each carrying the
old text, the new text and the expected ids by position: type a character in a paragraph, edit a
heading, insert a block before, insert a block after, delete the middle block, swap two different
blocks, swap two identical blocks, split a paragraph, merge two paragraphs, change a paragraph into a
list item, edit two blocks at once, duplicate blocks and delete the first, empty document to text, text
to empty.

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
2a. Before step 3 touches any stored record, the app does both of these:
   - Builds a full backup with `buildBackup` (notes, folders, attachments) and writes it to a durable
     copy in OPFS or IndexedDB under a separate key. This copy is the one that counts for the gate. It
     is kept until the migration passes verification, then deleted.
   - Shows a blocking prompt that offers the same backup as a download and asks the user to confirm they
     saved it. The prompt makes the user aware. It does not count as the gate on its own.
   If the durable copy cannot be written or read back, the migration does not run and the user is told
   why. The migration never starts on the strength of an export that was only attempted. This implements
   ADR-0011 invariant 3.
3. Migration reads each `Note.content`, parses it, and writes the document record. Before anything is
   removed, it reads the new record back, serializes it with `from: "raw"`, and compares it byte for
   byte with the original string. A mismatch leaves the old `content` in place and reports the note.
4. Only after every note passes does a later change stop writing `content`. Deleting the old field is a
   separate, reversible step with its own tests, and it does not happen in Phase 1.
5. Rollback at any point is "ignore the new records"; the old shape is still there and still readable.

## Sync and the backend

Sync is gated by ADR-0009. This ADR does not restate the gate.

## References

- `lib/document/types.ts`, `lib/document/parse.ts`, `lib/document/serialize.ts`, `lib/document/fixtures.ts`
- `lib/document/roundtrip.test.ts` and `lib/document/reconcile.test.ts` (136 tests across `lib/document`:
  byte round trip in both modes, per-fixture fidelity via `structureLosses`, element inventory, block
  identity, id continuity across an edit, edit propagation, parser-failure path, Arabic, RTL and bidi
  fixtures, unsupported syntax)
- `fixtures/document/` (one file per case plus a manifest) and `fixtures/document/id-continuity/`
- Gap audit 5.3, 5.4, 6.3; editor spec 1.5, 3, 22.2, 22.3, 22.4
