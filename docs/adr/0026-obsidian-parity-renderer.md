# ADR-0026: Obsidian's block and inline syntax is read by the renderer, and frontmatter stays in the note

- Status: proposed.
- Date: 2026-12-06.
- Relates to: ADR-0010 (one grammar per rule), ADR-0019 (the source-offset contract), ADR-0022 (transclusion is a link the renderer expands).
- Does not change: the note model, the backup format or its version, the graph's edge rule, or the wiki-link grammar.

## Context

A note written in Obsidian does not read the same here. `> [!note] Title` came out as a blockquote with the
marker visible; a `---` frontmatter block came out as a horizontal rule followed by an `<h2>` reading
`title: Hi`, because a line of text under `---` is a setext heading; `==highlight==`, `[^1]` footnotes, `^id`
and `((id))` block references were literal text; and `%%comments%%` were both visible and searchable.

Two of those are one bug in the sanitiser rather than a missing feature. `ALLOWED_URI_REGEXP` is applied by
DOMPurify to the value of every allowed attribute that is not URI-safe, so `align="left"` on a table cell and
`start="3"` on an ordered list were dropped as if they were URLs: table alignment was lost and a list that
starts at 3 rendered 1, 2, 3. `tabindex="0"` on a wiki link was dropped the same way, which is why a link
could not be reached from the keyboard.

The rule that shapes every decision below is the one `renderMarkdown` already follows: the note's text is the
source of truth, and a render is a pure function of that text. Nothing here adds a stored object, a second
copy of a note's data, or a parser that can disagree with another parser.

## Options considered

1. **A separate rich-text document model with block nodes.** Rejected: it is ADR-0008's question, it makes
   every one of these constructs an object that backup, search and sync must learn, and it would break the
   property that a note is a string a person can still read.
2. **A pre-pass that rewrites the note into HTML before markdown sees it.** Rejected: two parsers over the
   same text, and the rewrite has to re-implement code fences, escapes and nesting to avoid touching what it
   should not.
3. **marked extensions in `lib/markdown.ts`, one module per construct, all reading the note's own text.**
   Chosen. It is the same shape as `mathInline`, `mathBlock`, the wikilink tokenizer and the embed renderer,
   and it keeps every construct a pure function of the text.
4. **A `properties` field on `Note` (with a migration and backup version 5).** Rejected for this change; see
   the frontmatter decision below.

## Decision

### Callouts

- `lib/callouts.ts` owns the grammar: the type, Obsidian's aliases (`hint`→tip, `caution`/`attention`→warning,
  `error`→danger, `check`/`done`→success, `help`/`faq`→question, `cite`→quote, `fail`/`missing`→failure), the
  default title per type, and the `-`/`+` fold marker. A type this build has never seen is kept, drawn with
  its own name as the title, and given a class by shape (`CALLOUT_CLASS`), which is what Obsidian does and
  what keeps a note from a newer version readable.
- A block tokenizer in `lib/markdown.ts` reads the callout **before** markdown reads the blockquote, then
  lexes the body again as markdown. That is why a list, a fence or another callout inside one works, and why
  the callout ends exactly where the run of `>` lines ends.
- A foldable callout is a `<details>`/`<summary>`, not a div with a click handler: the browser already has
  one, it works before any script loads, and a screen reader already knows what it is.
- The tokenizer reads line by line instead of `src.split("\n")`. It is asked at every block start with
  everything that is left of the note, and splitting 760,000 characters there once per block is the quadratic
  cost the rest of this file was already written to avoid.

### Frontmatter, and why it stays in `Note.content`

- `lib/frontmatter.ts` exports **one** reader, `parseFrontmatter(content)`, returning
  `{ properties: { key, values[] }[], body, bodyStart, raw } | null`. It is the only place the block is read:
  the properties block, the search exclusion and any future editor affordance hang off it.
- The block stays in `Note.content`. It is the note's own text, so backup v4, sync, the editor's undo and the
  version history already carry it, and nothing has to learn a new field. A `properties` field would be a
  second copy of data that is already in the note, and the two would drift the first time one path wrote one
  and not the other. **No `Note` shape change, no backup version bump.**
- The grammar is the YAML a person writes in a note: top-level `key: value`, a quoted value, `[a, b]`, and a
  block list of `- item` lines. A nested map is not modelled: its lines are left out of the properties rather
  than drawn as a broken value, and the text itself is untouched.
- The block is stripped from what is parsed as prose, so `title: Hi` can no longer become a setext heading.
  The properties are drawn as escaped text in a block of their own at the top of the note; a key or a value
  is a value a person typed, never markup.
- The closing delimiter is looked for within the first 200 lines. A note that opens with `---` and never
  closes it is a note with a rule at the top, and scanning the whole file would let one stray `---` a
  thousand lines down turn the entire note into properties.

### The sanitiser

- `ALLOWED_URI_REGEXP` gains `#`: a fragment is a jump inside the rendered note (a footnote, a block
  reference) and cannot leave the page.
- The attributes that are not URLs are named in `ADD_URI_SAFE_ATTR` (`dir`, `align`, `start`, `tabindex`,
  `open`). That is the whole fix for the two symptoms in the context above, and it is the narrow one: every
  URL attribute is still checked, and `name` is still forbidden.
- `id` moves from `FORBID_ATTR` to a hook rule: an element may keep an id only if it is a heading, a block
  anchor, a footnote reference or a footnote item, and only in the shape `ANCHOR_ID` produces. Raw HTML in a
  note is escaped as text, so this is defence in depth rather than the only barrier.
- The same hook keeps a diagram's own vocabulary, inside an `<svg>` and nowhere else: a class by shape
  (`DIAGRAM_CLASS`), an inline style on `DIAGRAM_STYLE_PROPS` checked by the same value rule a formula's
  style passes, an id by shape (`DIAGRAM_ID`), and `role`, `aria-*` and `data-*`. A diagram library sanitises
  its finished SVG through this same instance (mermaid imports dompurify as an external and Next resolves it
  to this copy), and without the bargain the hook left shapes and nothing else: the classes that say what a
  shape is, the styles that colour it, the ids an arrowhead is referenced by and the labels' own markup all
  live in the attributes it removes. It cannot widen what a note carries, for the same reason the `id` rule
  cannot: raw HTML in a note is escaped as text and `svg` is forbidden, so the only SVG sanitised here is one
  a diagram library built and asked to have cleaned. `tabindex` is still removed, including inside a
  diagram: a focusable node in a rendered note is an interaction surface this change does not open.

### Footnotes, highlights and block references

- Footnotes are two tokens that have to agree. A reference numbers itself by the order it is read; a
  definition draws nothing where it is written and fills in the list at the end of the note. An unreferenced
  definition is not drawn, which is Obsidian's behaviour and the honest one. A footnote cited twice has one
  number and one id between its references, and the way back from the definition lands on the first.
- The list is built from state that lives for exactly one `renderMarkdown` call, so an embedded note gets its
  own list inside its own box instead of borrowing the host's numbering. Ids carry the pass number, so two
  rendered notes on one page cannot collide.
- `==text==` renders `<mark>`. The markers may not touch a space or another `=`, so `a == b` stays a
  comparison.
- `^id` puts an anchor on its line; `((id))` links to it. Both are fragment links (`href="#block-id"`), so
  the browser does the jump and no handler is needed. A marker is only read at the end of a line, so `2^10`
  stays a number. The link's label is the name that was written, not the referenced text: a link that
  silently quoted a line a thousand characters away would read as prose nobody wrote.

### Comments

- `lib/comments.ts` masks `%%…%%` with spaces, one for one. The mask is the note at the same length, so a
  match found in it is at the same offset in the note, which is what a snippet needs to cut the right words.
- Rendering parses the masked text, so a comment draws nothing. `lib/index-text.ts` composes the same mask
  with the frontmatter mask for search and snippets, so neither a comment nor a property is searchable.
- `%%` inside a fence, an indented block or a code span is code, because that decision is `maskNonProse` in
  `lib/links.ts` and nowhere else. An unclosed marker stays visible: half a marker is not a reason to hide
  the rest of the note.

### Headings, and links to them

- Headings carry `id="h-<slug>"`, from `headingSlug` in `lib/anchors.ts`, numbered on repeat (`h-notes-2`).
  The id is prefixed because DOMPurify refuses an id that collides with a property of the document, so a
  heading called "Title" would lose its anchor if the id were the bare slug.
- `[[Note#Heading]]` carries `data-wiki-heading` beside the unchanged `data-wiki`. The target is not folded
  into one attribute: `data-wiki` is what the click handler opens, and a target with `#section` glued on is a
  note that does not exist. `scrollToHeading(root, heading)` and `scrollToBlock(root, name)` are in the same
  module, so the id a link is written with and the id the renderer emits come from one function.

### The insert menu

- `lib/slash.ts` gains the constructs that already rendered but could not be inserted: Heading 1 and 4 to 6,
  strikethrough, math and math block, embed, image, highlight, callout, footnote and block reference. A
  callout inserts its marker and its body line with the caret after the marker; an image inserts
  `![](attach:)` with the caret where the id goes, because the id is what makes it render at all.

## Consequences

- **Task checkboxes: the renderer half only.** A box carries the offset of its own `[` in `data-task`, and
  only a render that asked for tickable ones carries it: the note's reader asks, and every other render - an
  AI answer, a preview, an embed - draws `disabled` boxes with no offset, so a box that cannot be written
  back never looks live. An embed's boxes stay inert in the render and are stripped again by `lib/embed.ts`,
  because that offset belongs to another note (ADR-0022). `toggleTaskAt` is the other half of the pair: it
  flips those three characters and refuses unless the offset really is a task marker at the start of a list
  item, so a click on a link's brackets writes nothing.

  **The click handler that calls it is not in this branch.** `components/Editor.tsx` passes
  `tasks: "live"` and holds the reader ref, and it imports `toggleTaskAt`, but nothing reads `data-task` on
  a click, so a box renders tickable and does nothing. The wiring belongs to the change that owns that file.
  `e2e/tasks.spec.ts` is written against the markup this renderer emits and has not been run: there is no
  browser in this environment. It is an acceptance test for the wiring, not evidence that the wiring exists.
- **Links to a heading: the renderer half only.** `[[Note#Heading]]` carries `data-wiki-heading` beside
  `data-wiki`, and `scrollToHeading` is in `lib/anchors.ts`, tested against a DOM. The read container does
  not read the attribute yet, so a heading link still opens its note and does not scroll. The same
  `e2e/tasks.spec.ts` covers it for the same reason and with the same caveat.
- **What this does not do.** The toolbar half of the insert gaps, and the click handlers above, are the
  app's side to build.
- `lexBlocks` (the live preview's entry point) strips inline tokens all the way down, so a callout comes
  back as a block of type `callout` with its header and without its body tokens. That is the existing
  contract rather than a choice made here; a preview that needs the body will have to keep container tokens.
- Mermaid fences are another agent's change in the same file and are not in this ADR.
- The block tokenizer order matters and is asserted: callout and footnote definition run before the built-in
  block rules, and the inline extensions run before marked's own escape and link rules. A new block
  extension that reads the whole of `src` must not split it.
- `renderChunks` still splits the note before rendering, so a heading id is unique within one chunk rather
  than across a note long enough to be drawn in parts. A repeated heading in two chunks would produce the
  same id twice; the second is not reachable by a fragment link. Recorded here rather than fixed, because
  fixing it means threading a counter through the chunk renderer and no note in the corpus hits it.
- The XSS corpus gains twelve payloads for these surfaces, and `lib/markdown.test.ts` reads each rendered
  note as a DOM. The class allowlist, the aria allowlist and the href check are all asserted, so widening any
  of them is a deliberate edit in the diff.
