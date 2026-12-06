# ADR-0023: A regex mode that cannot quietly destroy a note

- Status: accepted, 2026-12-06. Implemented in PR #92, merged as `6e1cd239`; the places where the shipped code differs from this decision are marked below.
- Date: 2026-12-06
- Relates to: ADR-0014 (the dispatcher and the single undo history), ADR-0011 (data-safety invariants), the editor and graph plan (E14).
- Does not change: the literal find path, the find bar's defaults, the replace commands' undo behaviour, or the workspace search box's query language.

## Context

Find is literal by design and says so in three places. `lib/editor/find.ts:1-6` records the reason: "A regular expression in a notes app is a data-loss feature wearing a productivity hat". `lib/editor/replace.ts:1-13` records the second half: the replacement is inserted exactly as typed, so `$1` and `$&` are ordinary characters. And the bar tells the person, in the UI: "Literal search, no patterns." (`components/FindBar.tsx:159`).

The seam was left open on purpose: `FindOptions` (`lib/editor/find.ts:8-16`) is described as the place a regex mode would arrive, and `escapeForRegExp` (`:32-34`) is the function that would stop being called. The replace commands already carry `caseSensitive` and `wholeWord` as optional args (`lib/commands/note-commands.ts:380-484`), so a third option travels the same road.

The feature is worth having: rewriting a whole notebook with a pattern is the one bulk edit a notes app cannot do by hand. It is also the one bulk edit that can silently rewrite text nobody meant to touch, which is why the constraints below are stricter than the feature.

## Options considered

1. **A flag on the existing functions.** Rejected: `findAll` would branch inside its match loop, and the literal path's guarantees (offsets exact under `u`, no expansion of `$`) would live behind an `if`.
2. **A separate `findRegex` function and a separate replace function, selected by the caller.** Chosen. The literal functions are not touched; a new pure function compiles the pattern and reports matches with the same `Match` shape, and the replace functions take a `Match[]` list rather than a query.
3. **Hand the work to the browser's `String.replace` with a pattern.** Rejected: `replace` expands `$&` and `$1` unconditionally, has no match limit, and cannot report offsets in the source, which the replace command needs (`offset` is an argument, `lib/commands/note-commands.ts:421`).
4. **A Web Worker with a hard timeout so a bad pattern cannot hang the tab.** Rejected for this batch, and it is worth being blunt about why: a worker can be terminated, so it would work, but it means copying a 2 MB note into a worker on every keystroke of the query, and the app's offline PWA path would carry a second engine. The size cap below buys most of the safety for none of that.

## Decision

### The option, in one place

- `FindOptions` gains `regex?: boolean`. `FindState` gains `regex: boolean` (`lib/editor/find-state.ts:14-22`), and `initialFind` starts it false (`:31`).
- The replace commands gain `regex: "boolean?"` in their arg specs (`lib/commands/note-commands.ts:382`, `:421`, and the `text.replaceAcross` path is unchanged because it carries whole bodies, `:455-484`), and the call builders (`:566-571`) pass it through. `findOptions(args)` (`:47`) gains the field, so every command that already reads the options gets regex mode with no further change, and undo is untouched: the inverse is still "put this body back".
- **The mode is never persisted.** `settings.editor` (`lib/settings.ts:42-50`) already stores `findMatchCase` and `findWholeWord`; it does not gain `findRegex`. A bar that reopens in regex mode because of a choice made days ago is a trap, and a person who wants a pattern can tick the box.

### Matching

- A new pure module, `lib/editor/regex.ts`. `regexMatches(text, pattern, opts)` (`:104`) compiles through `compileRegex` (`:70`), which builds `new RegExp(pattern, caseSensitive ? "g" : "gi")` (`:76-78`), walks matches with `DEFAULT_LIMIT = 10_000` (`:46`) and returns `RegexMatch[]` with `start`, `end`, `text` and `groups`.
- **No `u` flag on a user's pattern.** The literal path uses `u` because Unicode folding is what makes an Arabic match land on the right characters; a user's pattern is their own semantics, and adding `u` would reject patterns that are valid in JavaScript (an escaped `\_`, a lone surrogate class). Offsets are UTF-16 indices either way, which is what every other offset in the app already is.
- **No flags UI.** No `m`, `s`, `y` or `d` toggles: a pattern that needs multiline behaviour writes `[\s\S]`. Two checkboxes and a text field is the whole surface, and the third checkbox is the one that already exists (match case).
- **Whole word is disabled in regex mode**, visibly, with the reason on screen. Wrapping a user's pattern in `(?<!word)` lookarounds changes what the pattern means, and a control that silently edits the pattern is worse than a control that turns itself off.
- **An invalid pattern is a state, not an exception**: the bar shows the engine's message, reports `0 of 0`, and every replace button is disabled. Nothing is written, and the pattern is not "fixed" for the person.

### Replacing

- `replaceWithRegex(text, pattern, template, opts)` (`lib/editor/regex.ts:168`) and `replaceRegexMatchAt(...)` (`:185`) splice by the offsets the match list reported, exactly as the literal `replaceAll` and `replaceMatch` do (`lib/editor/replace.ts:27`, `:42`), so a stale match list refuses rather than replacing the wrong occurrence.
- **Expansion is on in regex mode and off in literal mode.** In regex mode a hand-written expander, `expandReplacement` (`lib/editor/regex.ts:144-165`), substitutes `$$`, `$&`, and numbered `$1` and `$12`; anything else, including `$<name>`, stays exactly as typed, and so does a group number that does not exist. It is hand-written rather than handed to `String.prototype.replace` because the caller already holds one match and because a replacement must never rewrite text nobody asked to change. In literal mode every one of those stays the characters the person typed. This is the one place the two modes disagree about what a replacement means, so the line under the fields names the mode: "Pattern mode: `$1` and `$&` expand, `$$` is a dollar. A slow pattern can still freeze the tab." in regex mode, "Literal search, no patterns." in literal mode (`components/FindBar.tsx:159`). The replacement field's placeholder is "Replace with" in both modes (`:132`), so the mode line, not the placeholder, is what carries the rule.
- **Replace across notes in regex mode shows its work before it commits.** The cross-note button builds a plan and asks one confirmation, whose sentence is `describePlan` (`lib/editor/replace.ts:88-95`): it names the match count, the number of notes, and up to `PLAN_NAME_LIMIT = 5` note titles with their counts, then summarises the rest ("and 1 more note"). It lists notes, not match-to-replacement pairs, and nothing is truncated to 60 characters. In literal mode the same sentence is used (`components/FindBar.tsx:90`).
- **Known gap, shipped:** the in-note "Replace all" (`components/FindBar.tsx:80-86`, button at `:138`) replaces every match in the open note with no confirmation at all, in regex mode exactly as in literal mode. The preview protects the cross-note action only. A confirmation for the in-note path is not built, and this document does not claim one.

### The safety envelope

The honest statement first: **a JavaScript regular expression cannot be interrupted.** It runs to completion on the main thread. A pattern with nested quantifiers can hang the tab for minutes on a large note, and no timer, `AbortController` or `Promise.race` changes that. So the envelope is built from things that can be checked before the engine starts, plus a cap on what it is allowed to scan.

- **A complexity check before compiling.** `isRiskyPattern(pattern)` (`lib/editor/regex.ts:65`) refuses a quantifier applied to a group that itself contains one (`(a+)+`, `(.*)*`, `(\w+){2,}`) through `NESTED_QUANTIFIER` (`:63`), with `RISKY_PATTERN_MESSAGE` (`:53-54`). It is a heuristic and the code says so: a backreference inside a quantified group and shapes like `(a|a)+` are not caught.
- **A size cap.** Regex mode refuses to run over more than `MAX_INPUT = 200_000` characters (`lib/editor/regex.ts:48`, checked at `:108`), with `INPUT_CAP_MESSAGE` (`:50`) saying so. The literal engine keeps its own ceiling (`NOTE_CONTENT_LIMIT`, 2,000,000, `lib/limits.ts:7`). The two numbers are the same today; they are separate constants, so raising one does not move the other.
- **A match limit.** 10,000 matches, unchanged (`DEFAULT_LIMIT`, `lib/editor/regex.ts:45`), which bounds the work a *successful* scan can do and keeps "3 of 10,000" honest. A truncated scan says "stopped at 10,000" in the bar (`components/FindBar.tsx:123`).
- **Cross-note replace in regex mode** computes its plan with the same compiled pattern, refuses if any note in the workspace is over the cap (naming it), and the confirmation says how many notes and matches. The plan is computed on demand, not on every keystroke of the query, because a workspace-wide regex scan per keystroke is the other way to hang the app.
- **The scan runs on the note being viewed for the live match count**, not on every note. Cross-note work happens once, when the confirmation is built.

### Interaction with the rest of the app

- **Live preview (ADR-0021):** a match can be in a block that is not the active one. The find bar's `onSelect` already means "put the caret here"; under blocks it means "activate this block, then set the range", which is the same change `jumpTo` needs.
- **Keymap and rebinding:** no new binding. The mode is a checkbox in the bar, and `find.open` / `find.replaceAll` keep their existing strokes (`lib/commands/keymap.ts:54-55`), including a person's own rebinding of them.
- **The command layer:** `text.replace`, `text.replaceAll` and `text.replaceAcross` are the only writers, as they are today; nothing in the bar writes a body directly (`components/FindBar.tsx:22-26` records why). A regex replace is therefore one undoable step with an exact inverse, and it never merges with typing (`mergeKey: () => null`, `lib/commands/note-commands.ts:413`, `:451`, `:484`).
- **The workspace search box** (`lib/search.ts`) is a different engine with its own query language and is not touched. Two query languages in one app is a cost this ADR accepts by keeping them in different surfaces with different placeholders.

### What it deliberately does not do in this batch

- No regex in the workspace-wide search box.
- No flags UI, no lookbehind helpers, no pattern library or history of past patterns.
- No streaming or worker-based matching, so no way to cancel a scan that is already running.
- No regex in the `[[` autocomplete, in tag filtering, or in any other surface.
- No change to what the literal path does, including its `u` flag and its literal `$` handling.

## Consequences

- The literal path stays exactly as it is, so nothing that works today can regress through this feature; the risk is confined to a mode that has to be switched on.
- A person who ticks the box and types `(` sees an error rather than an empty result, and one who types a valid pattern that matches everything sees, before a cross-note replace, a sentence naming the count and the notes it will touch. The in-note replace has no such sentence, which is the known gap above.
- The complexity heuristic will sometimes refuse a pattern that is fine. That is the intended direction of the error: the message says it looks like it could hang and offers the literal mode.
- A pattern that is slow but under the heuristic and under the size cap can still freeze the tab for seconds. This is stated in the UI's help text rather than hidden, and the escape is the same as the browser's: the tab can be closed, and nothing was written.
- Replace across notes in regex mode becomes a genuinely dangerous action. The confirmation preview and the size refusal are what keep it a deliberate one.

## What this does not decide

- Whether regex ever reaches the workspace search box, or whether that box grows a pattern mode of its own.
- Whether a worker-based matcher is worth building for long notes.
- Whether the complexity heuristic should become a real analysis (a proper regex complexity checker) rather than a set of shapes.
- Whether replacement expansion should also exist in literal mode behind an explicit `$$` escape.
- Anything about how a replace is previewed in the note itself (a diff view).
