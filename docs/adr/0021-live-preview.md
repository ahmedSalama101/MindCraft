# ADR-0021: Live preview as a block editor, not a rich-text framework

- Status: proposed.
- Date: 2026-12-06
- Relates to: ADR-0014 (the dispatcher and the single undo history), ADR-0019 (the renderer's source-offset contract), the editor and graph plan (E12, and the 5 ms rule), ADR-0020 (the token layer).
- Does not change: the note model (a note is still one string), the command layer, the undo history, the renderer's grammar, or the read-mode renderer's output.

## Context

Editing today is a `<textarea>` whose value is the whole note (`components/Editor.tsx:335-388`), with a Read toggle that renders the same text through `renderMarkdown` and sets it with `dangerouslySetInnerHTML` (`components/Editor.tsx:245` for the toggle, `:96` for the render, `:462` for the `dangerouslySetInnerHTML`). Two surfaces, one string.

That design is why the keystroke path is free. `onChange` goes straight to `text.edit` (`components/App.tsx:412`, command at `lib/commands/note-commands.ts:141-164`) and the parse happens only in read mode, chunked by `renderChunks` (`lib/markdown.ts:125-147`) and dripped in by `useProgressiveChunks` (`lib/progressive.ts:28-42`). Nothing parses while a person types. The 5 ms rule at 2,000 notes rests on that, and the earlier plan said so in as many words: live preview is the one candidate that spends the budget.

What "live preview" means here is Obsidian's default: the note is rendered as you look at it, and the block your caret is in shows its markdown source. Markers outside the active block are drawn, not shown.

## Options considered

1. **CodeMirror 6 with markdown decorations.** The standard answer, and the one Obsidian itself uses. Rejected on two grounds. Cost, measured today from bundlephobia (gzip): `@codemirror/state` 16.4 KB, `@codemirror/view` 80.4 KB, `@codemirror/language` 88.8 KB, `@codemirror/lang-markdown` 176.2 KB, `@lezer/markdown` 22.9 KB, so a realistic floor of 180 to 220 KB gzip for the editor alone, in an app whose entire runtime is four dependencies. And architecture: CodeMirror brings its own document and its own undo history, which would either duplicate or fight ADR-0014's single history, and it replaces the native textarea, which is the thing the phone keyboard, the IME and `dir="auto"` already work with.
2. **A textarea layered transparently over rendered HTML.** Cheap in code and wrong in principle: two layout engines have to agree pixel for pixel, in two directions, with two font stacks, or the caret sits beside the wrong character. Bidi text (Arabic with embedded Latin and digits) is exactly where they would disagree, and no test would catch it cheaply.
3. **A block editor: split the note at block boundaries, render every block as HTML, and swap only the caret's block for a textarea.** Chosen.
4. **A side-by-side or on-idle preview pane.** Not what was asked, and on a phone it halves a screen that is already small.

## Decision

### Blocks come from the parser, not from a regex

A new pure function, `blocksOf(content)` in `lib/markdown.ts` (or a sibling `lib/blocks.ts` if it grows), returns the note as an ordered list of `{ start, end, kind }` whose ranges cover the note exactly, with no gap and no overlap. The boundaries come from `marked`'s top-level tokens, placed in the source by the same monotonic forward scan ADR-0019 specifies for task offsets: each token's `raw` is located from the end of the previous one, so the pass is linear and no token is matched twice. No second grammar: a fence, a table or a list is a block because the parser says so.

That scan is the same mechanism ADR-0019 defines, which is not yet implemented at `7ef1d0b` (`data-task` appears nowhere in the repository). If ADR-0019's renderer work lands first, this reuses it; if it does not, this is where it gets built, and ADR-0019 then consumes it instead of defining a second one.

**What ADR-0019 consumes from here, in one line:** `blocksOf(content)` supplies the ranges, and `renderMarkdown` gains one optional `offsetBase` argument (additive, optional, synchronous) so the renderer emits `data-task` as `offsetBase + localOffset`; live preview passes nothing, so its signature requirement below is unchanged.

### The active block is a real textarea over a slice of the note

- The active block is the block containing the caret. It renders as a `<textarea>` whose value is exactly `content.slice(start, end)`, styled like today's editor.
- An edit produces a new full note by splicing the block's new text back at `start`, and dispatches the existing `text.edit` command with the whole body. There is no new command, no new undo path and no new merge key: typing still merges per note through `mergeKey: text.edit:<noteId>` (`lib/commands/note-commands.ts:164`).
- Every other block renders through the existing `renderMarkdown(blockText, notes)`, memoised per block on its text. Rendering a block therefore produces the same HTML read mode would produce for that block, including wiki links and the sanitizer's rules.
- The active block is never re-rendered while it has focus. Typing does not touch the DOM around it; moving the caret to another block commits and re-renders.

### Modes

Three modes exist, and all three stay in this batch:

- **Live**: the new default, blocks rendered with the active block as source.
- **Source**: today's textarea, unchanged, one keystroke away and remembered in `settings.editor.mode`.
- **Preview**: today's read mode, unchanged.

`settings.editor.mode` (`lib/settings.ts:42-44`) is validated today but never read by `App.tsx`. This is the feature that gives it meaning: it stores the last mode, and Live is the new default for a fresh install.

**Source mode is the accepted answer to a selection that spans blocks**, under two conditions: the mode toggle is a visible control in the editor header, reachable from the keyboard and not buried in a settings screen; and the value it stores is `settings.editor.mode`, so the choice survives a reload. That second condition is also the field's first real use, which is the point: a validated setting that nothing reads is a promise the app does not keep.

### The renderer interface, and who wins on a shared file

Syntax highlighting and KaTeX are landing in the renderer in parallel (`feat/renderer-highlight-math`). Live preview and that branch both touch `lib/markdown.ts`, so the seam is fixed here, before either lands.

**Live preview needs exactly one new export from the renderer, and no change to any existing one:**

```ts
export const lexBlocks = (src: string) => md.lexer(src);   // top-level tokens, no inline parse
```

`blocksOf` lives in a new `lib/blocks.ts` and consumes that. Nothing else in `lib/markdown.ts` changes for live preview: no new parameter, no new option, no edit to `TAGS`, `ATTRS`, `CLASS_OK`, `FORBID_TAGS` or the sanitizer hook, and no edit to the wikilink renderer. A rendered block is `renderMarkdown(blockText, notes)` and nothing else.

**Four rules the renderer branch must keep, because live preview depends on them:**

1. **`renderMarkdown` stays synchronous and returns a string.** Live preview renders one block during a caret move and cannot await. If a highlighter is asynchronous (Shiki's engine is), the synchronous render emits escaped text with a `language-x` class and the highlighting is a second pass afterwards, not an `async renderMarkdown`.
2. **The renderer stays a pure function of `(text, notes)`.** No ids, no counters, no timestamps, no per-call randomness in the output. Live preview memoises per block on the block's text, so an unstable output means a re-render on every caret move and diff noise in every test.
3. **The module-level `ctx` (`lib/markdown.ts:9`, assigned at `:151`) is assigned synchronously inside the call and never read across an `await`.** A deferred highlighting pass that renders two blocks interleaved would otherwise hand one block's notes to the other.
4. **Math and highlighting do not move block boundaries.** Inline math is an inline token and fenced code is already one block, so `lexBlocks` needs no knowledge of either. If the renderer branch adds a new *top-level* token (a display-math block, say), it must land with a `blocksOf` test for it in the same PR, because a boundary live preview does not know about is a duplicated character at a boundary.

**Who wins where they collide:** the renderer branch wins inside the parser, the extensions and the sanitizer (lines 17 to 108); live preview wins on its own new export and on `lib/blocks.ts`; neither touches `renderMarkdown`'s signature. If a conflict appears in `renderMarkdown` itself, the renderer branch's body is taken and `blocksOf`/`lexBlocks` are re-applied on top, because the renderer's behaviour is what the tests of both branches assert.

**Two renderer decisions settled with that build, recorded here because live preview renders their output:** KaTeX renders with `output: "html"` only, so no `<math>` element reaches the DOM and `FORBID_TAGS` keeps `math` with the corpus's mXSS chain intact; and highlighting uses our own token-coloured class names, with `CLASS_OK` (`lib/markdown.ts:60`) gaining exactly that reviewed set while `hljs-*` stays stripped. Neither is visible to live preview: a rendered block is still a string of HTML.

**Merge order:** `feat/renderer-highlight-math` first, then live preview rebased on it, then transclusion on top of both (it edits the wikilink renderer, which the renderer branch also touches). Live preview must be built against a renderer that already highlights, so that "a rendered block looks exactly like read mode" is true on the day it merges rather than a week later.

### What it deliberately does not do in this batch

- No WYSIWYG: the active block shows its markers, and no marker is ever hidden inside it.
- No inline widgets. A table, an image or a rendered task list outside the active block renders; it is not editable in place, and tapping it moves the caret to that block's source.
- No editing inside a rendered block. The rendered form is read-only; the caret's block is where text is edited.
- No selection across blocks. See the limitation below.
- No change to read mode, to the renderer's grammar, or to the note model.
- No syntax highlighting and no math of its own. Both arrive through the renderer branch, and live preview only has to render their output faithfully.

## Consequences

- The keystroke path keeps its current cost: typing writes a slice and dispatches one command, and no parse runs. What changes is the cost of *moving*, which is one block parse, and the cost of *opening*, which is the first screenful of blocks rather than the first chunk.
- A selection that spans blocks cannot be edited as source, because rendered text is not source. The escape hatch is explicit and one tap away: Source mode. Anything else (a cross-block selection that silently maps back to source offsets) would be a second offset model, and this ADR exists to avoid one.
- Find and replace must open the block that holds a match before it can place the caret. `jumpTo` (`components/Editor.tsx:220-229`) and the find bar's `onSelect` (`components/Editor.tsx:318-326`) both become "find the block, then set the range", and both must work when the match is in a block that is not the active one.
- The `[[` menu, the `/` menu and the toolbar keep working because the active block is a real textarea with a real selection; their positioning moves from the note's caret to the block's caret.
- A long block is a long textarea. The chunk guard protects the renderer, not the editor, so a single 200,000-character paragraph still becomes one textarea; the limit already exists (`lib/limits.ts:11`) and this is where it starts to matter.
- ADR-0019's clickable checkboxes become visible in Live mode only where the offset contract exists; until then a checkbox outside the active block is rendered and inert, which is what read mode does today.
- If the block boundaries are ever wrong, the visible symptom is a duplicated or lost character at a boundary. That is why `blocksOf` gets a property test over a corpus of notes (every character in exactly one block, ranges contiguous, concatenation equals the input) before any component uses it.

## What this does not decide

- Whether the note model becomes a document tree (ADR-0008). This works on a string and would be replaced, not extended, by a tree.
- Syntax highlighting and math inside code and inline spans; both are dependency decisions in the plan.
- Whether Source mode survives the next batch.
- Mobile-specific affordances (a keyboard accessory bar, a block picker).
- Collaboration, cursors, or multi-block operations.
