# ADR-0028: The note body's undo belongs to the editor that holds the text

- Status: accepted, 2026-12-09.
- Date: 2026-12-09
- Relates to: `lib/editor/undo-routing.ts`, `components/App.tsx` (the key handler and `undoRoute`), `lib/commands/history.ts`, `lib/commands/note-commands.ts` (`text.replace`, `text.replaceAll`, `text.replaceAcross`), `components/CodeMirrorSurface.tsx`, `lib/editor/codemirror-setup.ts`, ADR-0021 (live preview, the editor this replaces).
- Does not change: the command layer, the session history's cap and merge window, the autosave, merge and export paths, the renderer, or Read mode.

## Context

The editor is being replaced with CodeMirror 6 behind a flag (`?editor=codemirror`). CodeMirror keeps its own undo history for the document it holds. The app keeps a second one: `lib/commands/history.ts`, one stack of 200 steps, where consecutive `text.edit` commands to the same note inside one second merge into a single step.

Until now the two did not collide, because the app decided who owned Ctrl+Z inside the body with one bit. `undoRoute` (`lib/editor/undo-routing.ts`) sends undo to the app only while the body's last write came from a command rather than from typing, and to the browser's own field undo otherwise. That rule exists because a replace writes the textarea's value directly: the browser has no entry for it, so Ctrl+Z in the note would otherwise do nothing, which is the first thing anyone tries after a replace.

A CodeMirror surface breaks the premise of that rule. The body is a `contenteditable` element rather than a textarea, so the app's `bodyEl` comparison cannot name it, and the browser's "field undo" is CodeMirror's history, not the browser's. Left alone, the app would keep recording body edits it can no longer undo, and the island's Undo button would revert text underneath a surface that does not know it happened.

## Decision

**CodeMirror owns the history of the note body. The session history keeps everything outside it.**

1. Typing in the note is undone by the surface, at the caret, as it always was in a text field.
2. A command that rewrites the body (find-and-replace, replace all, replace across notes, an AI apply, a version restore, an insert from the island) reaches the surface as **one CodeMirror transaction annotated as a single user event** (`input.replace`), so one Ctrl+Z takes the whole command back. The surface replaces only the span that actually changed, so the caret maps through the command instead of jumping to the top of the note.
3. The island's Undo control calls the surface's undo while the surface is mounted, because the body's history is the surface's.
4. Everything else stays with the session history: renames, deletes, restores, favourites, space moves, cross-note replace, and the palette's own undo steps outside the body.
5. `bodyRef` is not wired to the new surface. The app's `undoRoute` therefore never claims a key pressed inside it, which is the correct answer under this decision, and no replacement prop is needed for it.

## What this changes for a person

- Ctrl+Z inside the note always means "undo the last thing that happened to this text", whether they typed it or a command wrote it. A replace is one step, not a run of steps.
- The island's Undo button and Ctrl+Z agree with each other while the note is open.
- A command's step is still recorded in the session history, so an undo pressed outside the body (in the palette, or with focus on the sidebar) can still reverse it. When that happens the text arrives in the surface as one more undoable change rather than as an invisible one.

## Consequences

- Two histories still exist, and the session's copy of a body edit is not what undoes it inside the note. That is a deliberate duplication: the session history is what makes a cross-note replace and a space switch reversible, and the surface history is what knows the caret.
- The rule is now "the surface owns what it holds", so any future writing surface has to answer the same question in the same place: its own history for its own text, one annotated transaction for every command that writes it.
- `lib/editor/undo-routing.ts` keeps its job for the block editor, which is still what a visitor without the flag gets. It becomes dead code when the old editor is deleted (the inventory's stage 5), not before.

## Alternatives considered

1. **Turn off CodeMirror's history and let the session own everything.** Rejected: it would undo at the wrong place and the wrong size. The session's steps are whole note strings with a one-second merge window, so a burst of typing would undo as one lump and the caret would land wherever the app put it.
2. **Keep both histories and let each undo its own writes.** Rejected: two Ctrl+Z presses would take turns undoing each other's work, which is the failure the app's old `programmaticWrite` bit existed to prevent for one element.
3. **Record command writes in the surface's history but not in the session's.** Rejected for now: the session's stack is what a cross-note replace and a space switch are undone through, and dropping body steps from it would make those two operations skip the body they changed. Revisit when the old editor is deleted and the session's body steps have no reader left.
