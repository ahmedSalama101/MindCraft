# ADR-0022: Transclusion is a link the renderer expands, not a new document type

- Status: proposed.
- Date: 2026-12-06
- Relates to: ADR-0010 (one grammar per rule), ADR-0019 (the source-offset contract), ADR-0021 (live preview and the block renderer), the editor and graph plan (E13).
- Does not change: the note model, the backup format, the search index, the graph's edge rule, or the markdown grammar for anything other than the `!` prefix on a wiki link.

## Context

`lib/links.ts` is the only definition of a wiki link (`lib/links.ts:41`, `linkAtStart` at `:63-77`), and `lib/markdown.ts:161-172` renders links through `linkAtStart` so the reader and the backlink scanner cannot disagree. `![[Target]]` was not a link before this change: `LINK` had no `!` prefix, so `linkAtStart("![[Target]]")` failed at the `!` and the reader saw an exclamation mark followed by a link. The tokenizer's `start()` is not what decides that: marked 15 tries an inline extension at every position, before its own escape rule, so the anchored match in `linkAtStart` is the only thing that decides where a link begins. Amendment 1 corrects an earlier version of this paragraph, which said `start()`'s return of the `[[` index was what kept the `!` as text.

The earlier plan put transclusion behind ADR-0008 (a canonical document model). That gate is worth revisiting, because an embed needs no new data: the note is still a string, the embed is still characters in it, and the expansion happens at render time. Nothing is stored that a backup, a search index or a sync would have to understand. This ADR decides that, and confines the feature to what that argument covers.

## Options considered

1. **Expand embeds into the note text on save (a materialised copy).** Rejected: it destroys the distinction between an embedded note and a pasted one, doubles every edit, and makes a rename rewrite content that the person never typed.
2. **A new note type or a document tree with embed nodes.** Rejected for this batch: it is ADR-0008's question, and it would make an embed a stored object with an identity that backup v4, search and the graph would all have to learn.
3. **A render-time expansion: the link grammar gains a `!` prefix, and the renderer replaces the embed with the target's rendered body, under depth, cycle and size limits.** Chosen.
4. **A separate `![[...]]` grammar outside `links.ts`.** Rejected on ADR-0010's rule: a second scanner is how backlinks and the reader drifted apart before, and `![[x]]` must be exactly as visible to backlinks, the graph and rename as `[[x]]` is.

## Decision

### The grammar

- `LINK` (`lib/links.ts:41`) gains an optional leading `!`, and `LINK_AT` (`:45`) follows automatically because it is built from `LINK.source`. One expression, one scan.
- `WikiLink` and `LinkParts` gain `embed: boolean`. `raw` includes the `!` when there is one, and `start` points at the `!`, so a rewrite splices the whole thing including its prefix.
- `scanLinks` (`:176-192`) therefore returns embeds in the same list as links, in document order, with correct offsets. Backlinks (`lib/notes.ts:20-23`), the graph (`lib/graph.ts:120-140`), the outbound panel (`lib/link-panels.ts:13-23`) and the `[[` suggestions all keep working without a change: an embed is a link that happens to render differently.
- `renameLinks` (`:202-217`) must re-emit the prefix: the splice becomes `` `${l.embed ? "!" : ""}[[${to}${heading}${alias}]]` ``. Without that, renaming a note silently turns every embed of it into a plain link. This is one line and it is the most likely bug in the whole feature.
- `maskNonProse` (`:89-173`) needs one change, not none: its backslash-escape class gains `!`. `\![[x]]` is a literal exclamation mark followed by an ordinary link, which is what the renderer already draws, so the scan has to agree. The rest of the original bullet holds unchanged: `![[x]]` inside a fence, a comment or an indented code block is blanked before the scan sees it.

### The rendering

- In the wikilink renderer (`lib/markdown.ts:165-172`), an embed emits a container instead of a span: `<div class="embed" dir="auto">` holding a caption and the target's body. The caption is `<div class="embed-caption"><span class="wikilink" data-wiki="<target>">` naming the target, so a reader can tell an embed from the note they are in, and the editor's existing `[data-wiki]` handler opens it; nothing new is wired for that. The body is `<div class="embed-body" dir="auto">` around the target's rendered markdown. There is no `data-embed` attribute: nothing reads the target back out of the DOM, and the sanitizer hook removes every `data-*` attribute except `data-wiki` on a wikilink span, so a `data-embed` would need a carve-out with no reader. Direction is decided in the next bullet, which is not cosmetic and must not be simplified.
- The target's body is produced by the same `renderMarkdown(target.content, notes)`, so it is sanitized by the same hook and looks exactly like the note looks on its own. The parent's own sanitize pass runs over the assembled output afterwards; double sanitizing is accepted because it is idempotent and it means the embed cannot introduce an attribute the parent would have stripped.
- **Direction.** The box carries `dir="auto"` and so does the body; the caption carries none. Without them an embed inherits the read container's direction, which is the host note's, so an Arabic note inside an English one is laid out as a left-to-right paragraph with its full stop at the wrong end. The caption deliberately has no `dir` of its own: it is the box's first content, so the box resolves its direction from the title and the caption inherits it. Measured in Chrome, with `dir="auto"` on the caption as well as on the box, the box is left with no text of its own to resolve from and computes `ltr` while the caption and the body compute `rtl`. The body needs its own because the box's first strong character is the title, so a note whose title and body are in different scripts would otherwise lay its body out in the title's direction. The app's own line inside a box (a refusal, or "This note is not written yet") carries `dir="auto"` too, because the caption above it can be in another script than the sentence. `dir` is in the sanitizer's `ALLOWED_ATTR` and also in `ADD_URI_SAFE_ATTR`: DOMPurify checks every allowed attribute's value against `ALLOWED_URI_REGEXP`, so without the second entry `dir="auto"` is silently dropped and nothing in the HTML shows why. A hook then strips `dir` from every element that is not the box, its caption, its body or its note line (`DIR_OK`), so a direction cannot be set on anything else in a note. See Amendment 2 for the measurements.
- **Cycle detection** is a stack of note ids carried down the recursion, with the titles kept for the message. The note being read joins the stack on the first embed of a render pass, so `A → B → A` is refused at B's embed of A rather than one level deeper, and a note that embeds itself is the one-entry case. A target already on the stack renders a visible line, `Circular embed: A → B → A`, and nothing else.
- **Depth is capped at two** (a note, its embeds, and their embeds). At the cap, a further embed renders as a link with a note that it was not expanded.
- **Size is capped.** The rendered characters of all embeds in one note are counted, and past 400,000 (twice `LARGE_NOTE_CHARS`, `lib/limits.ts:11`) the remaining embeds render as links with a line naming the note that was too large. The count is per `renderMarkdown` call, and a note over `LARGE_NOTE_CHARS` is rendered in chunks, so for such a note the ceiling is 400,000 per chunk rather than per note; that is still bounded, because a chunk is at most 200,000 characters and each chunk is one call. The renderer never silently truncates, which is the rule the reader already follows for long notes (`renderChunks`, `lib/markdown.ts:388`).
- **`data-task` is stripped from embedded output.** After ADR-0019 lands, a checkbox carries the offset of its own note; inside an embed that offset belongs to the target, and a click would dispatch a toggle against the wrong note. Until the offset contract exists this is moot (checkboxes are rendered `disabled` at `lib/markdown.ts:306-307`), but the strip belongs in the same change that makes them clickable, not later.
- A missing target renders a block that says the note is not written yet and offers the same create action the links panel offers (`components/Editor.tsx:281-282` has the pattern), because an embed of a note that does not exist is a to-do, not an error.

### Section embeds

`![[Note#Heading]]` is in scope. `headingsIn` (`lib/headings.ts:14-33`) already returns every heading with its offset, read through the non-prose mask, so the slice is: find the heading whose text matches case-insensitively, take from its line start to the start of the next heading of the same or a higher level (or the end of the note). If no heading matches, render the refusal line naming the heading and the note.

The slice is rendered as its own markdown text, which means its block structure is recomputed from a fragment. That is correct for display and **wrong for any offset that escapes into an action**: the same `data-task` rule applies, and it is why embeds are read-only in this batch.

### Where it appears

- Read mode, and live preview once ADR-0021 lands (an embed is one block, so the block renderer gets it for free).
- Source mode shows `![[Target]]` as text, which is correct: that is what is stored.

### What it deliberately does not do in this batch

- No editing inside an embed. Tapping an embed's caption opens the target note.
- No block-level embeds (`![[Note#^block-id]]`); that needs block ids, which is ADR-0008.
- No embed of an attachment, no image transclusion beyond what `attach:` already does.
- No search over embedded text, and no change to the search index (see below).
- No live updating of an embed while the target is being edited in another tab; the parent re-renders when its own note changes, which is when the block is re-rendered.

## Consequences

- **Backup does not change.** An embed is characters in a note body; `BACKUP_VERSION` stays 4 (`lib/backup.ts:24`), and a backup written by this build restores into an older build as a plain `!` plus a link. That is the strongest argument for the render-time design and the reason this does not need ADR-0008.
- **Search does not change, deliberately.** A search hit is a note whose own text contains the words. If embedded text were indexed, a hit would point at a note that does not contain the word, and "replace in all notes" would rewrite nothing visible. The consequence to accept is that a word visible on screen inside an embed is not findable from the parent note.
- **The graph gains edges.** An embed is a link, so an embed hub raises a node's degree and its radius. That is honest (the note really does depend on those notes) but it changes the picture, and it is worth saying before it appears.
- **The outline does not include an embed's headings.** The parent's outline lists the parent's headings (`lib/headings.ts`, called from `components/Editor.tsx:204`); an embed's headings are inside a rendered block and are not part of the parent's source.
- **A note that embeds a note that embeds a note is now three renders on open**, which is why the size cap exists and why the block renderer's memoisation matters.
- **RTL and Arabic:** an embed decides its own direction instead of inheriting the host's, and the caption follows the title rather than the parent note. Measured in the built app, notes made through the UI and read with the app's own Read button: an Arabic note embedded in an English host gives box, caption, body and embedded paragraph `rtl`; an English note in an Arabic host gives box, caption and paragraph `ltr`; an Arabic note inside an English embed inside an English host gives the inner box `rtl`. Three e2e tests read these off `getComputedStyle`, because a screenshot was what let the wrong version of this through once.
- **A `!` is a prefix, not punctuation.** `wow![[Target]]` is an embed with the word in front of it, not a link that happens to follow an exclamation mark, because the `!` is consumed by the grammar. That is what Obsidian does and what this renderer does, so it is the right answer; it is only surprising, and it is in the XSS corpus by name so a later change cannot make it a link again without a test going red.

## Amendment 1 (2026-12-06): the escape class, and `linkStart`

Written after the first commit of `feat/transclusion` (`dff31b5`), which deviated from this ADR in one place and flagged it. The deviation is accepted, and this section replaces the two claims above that the code did not bear out.

**The escape class is the right lever.** `maskNonProse`'s escape list already held `[`, `]`, backtick, `*`, `_`, `#` and `~` for exactly this reason: a character the grammar gives meaning to can be escaped, and the escaped form must not be scanned. `!` became such a character the moment `LINK` gained the prefix, so it belongs in the same list. Fixing the disagreement instead at the point where the two readers diverge would give the scan and the renderer separate escape rules, which is the drift ADR-0010 exists to prevent.

Measured on `dff31b5`:

- `scanLinks("\\![[A]]")` returns one link, `raw: "[[A]]"`, `start: 2`, `embed: false`, and `lib/markdown.ts` renders that input as a literal `!` followed by a plain wikilink. The reader and the backlinks now agree.
- The corpus entry is in `lib/links.test.ts` under "an embed is a link with a `!` in front".

**`linkStart` is not needed for correctness, and it is a second grammar.** It was added so the tokenizer's `start()` would see the `!`, on the theory that `start()` returning the `[[` index was what hid the prefix. Measured with marked 15.0.12 on the same six inputs (`![[A]]`, `\![[A]]`, `x![[A]]`, `` `![[A]]` ``, `[[A]] ![[B]]`, `!![[A]]`), the rendered HTML is identical whether the extension's `start()` returns `indexOf("[[")`, returns `linkStart`, or is absent: the inline tokenizer is tried at every position before marked's escape rule, so the anchored `linkAtStart` match does the work.

What `linkStart` does add is a reader that disagrees with the scan on the very case the mask change was made for: `linkStart("\\![[A]]")` is `1` while the scan puts the link at `2`, and `linkStart("`![[A]]`")` is `1` while the scan returns no link at all. Today that costs nothing, because nothing consumes the return value in a way that changes output. It becomes a bug the day a marked version honours `start()`. **Decision: delete `linkStart`.** The tokenizer's anchored match is the one reader. If a future marked needs a hint, the hint must be computed from the masked source, and the "the renderer and the link set agree" corpus must then include an embed, an escaped bang and an inline code span.

**`renameLinks` keeps the prefix, including with a heading and an alias.** Verified on `dff31b5`: `![[Old#Part|shown]]` becomes `![[New#Part|shown]]`, `![[Old\|shown]]` keeps its escaped pipe, `!![[Old]]` becomes `!![[New]]`, `wow![[Old]]` keeps the bang as text before the embed, an embed inside an inline code span is untouched, and an embed of a different note is left alone. One behaviour to know about rather than fix: a rewrite re-emits the link in normalized form, so `![[ Old # Part ]]` comes back as `![[New#Part]]`. Plain links already behaved that way before this change.

## Amendment 2 (2026-12-06): direction, and the `data-embed` this ADR promised

Written after QA built `feat/transclusion` at `f2ba6b3` and measured the embed's direction in the browser. Two claims in the Decision were wrong about what the code did; they are corrected there rather than here, and this section records what was measured and why the shape is what it is, so that neither correction is undone as a simplification.

**The container carries no `data-embed`.** This ADR asked for one. Nothing reads the target back out of the DOM: the caption is a wikilink span and opens the target through the editor's existing handler, and the sanitizer's hook removes every `data-*` attribute except `data-wiki` on a wikilink span, so a `data-embed` would have needed its own exception with no reader.

**What that costs anything that wants to find an embed.** With no `data-embed`, locating an embed by its target has exactly one route: the `data-wiki` on the `span.wikilink` inside `.embed-caption`, the same attribute a plain wiki link carries. That is enough for the tests here and for the caption's own click handler, and it is the limit: `.embed` says an embed is present, not what it is of. A future feature that needs the target, or needs to tell a section embed from a whole-note one, has to read it off the caption or add an attribute deliberately.

**The caption does not follow the parent's direction.** It follows the title, because the box resolves from it. With `dir="auto"` on the box and on the caption both, Chrome computed `ltr` for the box while the caption and the body computed `rtl`: a `dir="auto"` child leaves its parent nothing of its own to resolve from, and the fallback is `ltr`. The measured matrix in the built app, notes made through the UI and read with the app's own Read button:

- English host embedding an Arabic note: `.prose-md` `ltr`, box `rtl`, caption `rtl`, body `rtl`, embedded paragraph `rtl`.
- Arabic host embedding an English note: `.prose-md` `rtl`, box `ltr`, caption `ltr`, embedded paragraph `ltr`.
- English host, English wrapper, Arabic note: inner box `rtl`.

What the fix took, in the order it was worked out, because the commit shows only where it ended. Adding `dir` to `ALLOWED_ATTR` on its own was not enough: DOMPurify checks every allowed attribute's value against `ALLOWED_URI_REGEXP`, so `auto` was dropped and the sanitized HTML came back with no `dir` anywhere. That is a step inside the work that became `a456b6b`, not what `a456b6b` ships: that commit carries `ALLOWED_ATTR`, `ADD_URI_SAFE_ATTR` and the `DIR_OK` check together, and the DOM at `a456b6b` measures `dir="auto"` on the box and the body with the caption bare. The pair is what makes direction work and the hook is what keeps it on the four embed elements; removing either half breaks direction with nothing failing on the sanitizer alone, which is why the e2e reads computed styles and not the HTML.

**One line inside a box belongs to the app, not to the note.** A missing or refused embed says so in English. Under an Arabic caption the box resolves `rtl`, so that sentence came out right-aligned in an Arabic host; it now carries `dir="auto"` and resolves from itself.

## What this does not decide

- Whether an embed is ever editable in place.
- Whether transclusion becomes a document-model feature (ADR-0008) with block ids and a stored embed node.
- Whether the search index should include rendered content in some later form.
- Whether the graph should draw embed edges differently from link edges. Today it does not.
- How an embed interacts with version history: an embed is not a copy, so a restored version of the parent renders whatever the target says at that moment.
