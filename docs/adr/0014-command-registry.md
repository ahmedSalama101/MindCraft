# ADR-0014: Command registry, the single mutation path

- Status: accepted (owner's delegate, 2026-12-05; this is the supervisor's acceptance on the owner's behalf, not the owner's own)
- Date: 2026-12-05
- Relates to: ADR-0008 (block ids), ADR-0009 (Phase 1B), ADR-0011 (data safety), ADR-0013 (pending queue)

## Context

EDITOR_SPEC section 22 lists "Command and Shortcut System" as its own boundary, and Phase 1B needs undo/redo, a pending-operation queue, shortcuts and a palette. All four need one answer to "what changed, and how do I reverse or replay it". If components mutate notes directly, none of them can be built without rewriting those call sites. ADR-0008 also leaves one thing open: a swap or drag is a retire plus a mint, so block ids survive a move only if a command carries the id.

Inventory of main at 19b3f4d (by the supervisor's specialist, read as fact): every in-app note change ends in one `setNotes` call and one debounced (250 ms) `writeDoc` of the whole workspace as a single IndexedDB put, so a pure note change cannot half-apply on disk. Half-applying happens only where a path touches more than one store (notes doc, attachments store, localStorage, AI key doc, caches). Six paths need more than "route it behind the dispatcher", and are handled in the section "Paths the dispatcher does not cover". No slash-command code exists on main, so nothing here assumes a handler to route.

## Options considered

1. Keep direct mutation in components and add undo by snapshotting the whole note. Cheap now. Rejected as the only mechanism: snapshots are large for big notes, say nothing about intent, and give the queue nothing to replay.
2. A registry where every user-visible mutation is a named command with typed arguments, run through one dispatcher. Chosen.
3. Event sourcing of all state. Rejected for now: a heavier framework than the core workflow has validated (section 22: avoid a large framework first).

## Decision

- A command is `{ id, args }` run by `dispatch(command)`. Each registered command declares: a name, a typed argument schema, a `precheck(state, args)` that returns ok or a reason, an `apply(state, args)` that returns the new state, and an `inverse` (a command that undoes it) or a snapshot of the affected block or note when no inverse can be written exactly.
- The dispatcher is the only code allowed to change note or document state. UI components, shortcuts, the palette, slash commands, AI proposals the user accepted, and import all go through it. Reviewers block direct mutation outside it.
- Atomicity. A command either applies completely or refuses and changes nothing. `precheck` runs first. `apply` computes the new state without writing, and the dispatcher commits it as one step. If anything fails, the old state stays, no history entry is made, nothing is queued, and the user gets the reason in words. Partial state is never acceptable. A command that spans several blocks is one command with one history entry.
- History. Each applied command appends `{ command, inverse or snapshot, time }` to an in-memory history per note. Undo applies the inverse as a new command through the same dispatcher. Redo replays the original. A new command after undo clears the redo stack. History is not persisted in Phase 1B. After a reload it starts empty, which is stated in the UI.
- Typing granularity. Consecutive `text.edit` commands on the same block merge into one history entry while each follows the previous within 1000 ms. The merge stops at a pause longer than that, a cursor move to another block, any other command, or losing focus. The merged entry's inverse restores the text from before the first keystroke. The 1000 ms value is a starting point to tune by measurement, and changing it needs no ADR.
- Queue hook. After a successful commit the dispatcher hands `{ command, resulting revision }` to the pending-operation queue (ADR-0013). The queue never changes state itself.
- Shortcuts, palette entries and slash commands are bindings to registered command ids. They hold no logic of their own. Slash commands do not exist on main yet. This ADR defines the binding they will use and does not assume a handler.
- AI edits are commands too, created only after the user accepts a proposal (section 22). Until then they are not dispatched.

### Moving blocks: `block.move`

- `block.move { blockId, toIndex }` moves a block and keeps its id. Its inverse is `block.move` back to the old index. A swap of two blocks is two `block.move` commands in one compound command. A drag is one `block.move`.
- Rule: every UI path that moves a block goes through `block.move`, never through a delete plus an insert. Otherwise the command exists and nothing uses it.
- Consequence for ids (see ADR-0008, "Id continuity across an edit"): a swap or drag done as a text edit is a retire plus a mint, so ids change. Both ids surviving a swap or a drag happens only through `block.move`. Text-level edits that happen to reorder blocks keep the ADR-0008 behaviour, and that is not a bug.
- `block.move` refuses, with a reason, when the block id is not in the note, when `toIndex` is out of range, or when the note changed since the command was prepared (stale revision).

### What registered commands start with

Phase 1B registers only commands that already exist as user actions, plus `block.move`. Step one is an inventory of every place that mutates notes today, which becomes the first list of commands. No new editing feature rides on this ADR.

## Paths the dispatcher does not cover

These six are not note commands, or are hurt by being treated as one. Each is under the same invariant (ADR-0011: nothing is lost silently, complete or refuse), enforced in the persistence adapter (EDITOR_SPEC boundary 8), not in the dispatcher.

1. **Persist gate (load path).** Today, if the first read of the workspace throws, the app seeds three welcome notes and the persist effect overwrites the real workspace 250 ms later (reproduced with a probe). Rule: the adapter has a state `unloaded | loaded | confirmed-empty | failed`. `writeDoc` refuses in `unloaded` and `failed`. `confirmed-empty` means the read succeeded and found no document, which is the only state in which welcome notes may be seeded. A read that throws puts the app in `failed`: read-only recovery screen with the error in words, a retry button, and an export of anything held in memory. It never seeds and never writes. This rule lives in the adapter, outside the dispatcher, because load is not a command.
2. **Cross-tab last-writer-wins.** The stored workspace carries an integer `revision` (absent on existing data means 0, an additive change that falls under ADR-0011 invariant 3: backup first, and a fixture for every earlier stored version). A tab remembers the revision it loaded. `writeDoc` does a compare-and-set inside one IndexedDB transaction: read the stored revision, refuse if it is newer than the one this tab holds, otherwise write with revision + 1. On refusal nothing is written and the user sees a message: another tab changed the notes. The tab keeps its in-memory state and offers an export of it and a reload. It never overwrites. This is a local guard, not sync. Known limit: the revision covers the whole workspace, so two tabs editing different notes still collide. Per-note revisions belong to ADR-0012.
3. **eraseAll.** It is a hard delete, so it needs an explicit confirmation and an offer to export first (ADR-0011 invariant 2). It becomes `workspace.erase`, an operation with a fixed step list: notes doc, attachments, localStorage keys, AI key doc, caches. Each step reports success or failure, none is swallowed, and after the last step the adapter reads every store back to confirm it is empty. The page reloads only after that check passes. If any step fails or any store is not empty, no reload happens, and the user is told which stores still hold data. The persist gate stays closed during the operation so no write can re-create data.
4. **attachTo.** Bytes are written to the attachments store first and the link is appended to the note afterwards. Bytes with no link (note deleted, tab closed inside the 250 ms debounce) leave an orphan, and no inverse exists. Rules: `attachment.add` is a compound command whose commit flushes the document write immediately instead of waiting for the debounce, so the window is closed. If the link cannot be appended, the command deletes the bytes it just wrote (compensation, only bytes it created in this call). Orphans from older sessions are never deleted automatically. A startup check lists them in Settings and the user decides.
5. **Load never shortens stored data.** Today `sanitizeNotes` silently drops notes (bad id, empty title, duplicate id, over 5000 notes) and truncates content past 2,000,000 characters, and the first persist writes the cleaned result back, which makes the loss permanent. Rule: a load never causes stored data to be shortened. Every dropped or truncated record is first written, whole and unmodified, to a `quarantine` store, then reported to the user with a count and the reason per note. The sanitised workspace is written only after the quarantine write is confirmed. Quarantine is its own store with its own schema, named and specified in ADR-0012. It is bounded by the user's action (restore, export or delete) and not by a cleanup job. No one should add a cleanup job, however tidy it looks, because that would delete user data silently. Quarantined records appear in Settings with a restore or export action. Tests: a load of a workspace with each bad shape leaves its raw bytes recoverable.

6. **Import.** `restoreFile` writes attachment bytes, then the notes and folders are set, then the debounced persist runs, and the success alert fires before any of it is on disk. It can half-apply, and today it does. It replaces or merges a workspace, so it is not a note command. Import is one operation, `workspace.import`, with these rules:
   - Before anything is written, the adapter makes the durable pre-import copy of the current workspace (ADR-0011 invariant 3, same mechanism as ADR-0008 step 2a). No copy, no import.
   - The file is parsed and fully validated first. Records that fail validation go to quarantine (path 5) with a per-note report, and are never dropped silently.
   - Files and notes commit together or not at all. The adapter writes attachment bytes and records which ids this import created. It then commits the notes and folders as one write, immediately and not debounced, through the revision check of path 2. If the note side fails, the operation deletes only the bytes it created and leaves the existing workspace untouched.
   - Existing notes are never overwritten silently. A note id that already exists locally keeps the local note, and the imported note is added as a separate copy with a new id and a visible mark in the note list, not only in the import message, because a copy nobody can see is a copy nobody knows about. This follows ADR-0004 (keep both). Merge versus replace is an explicit user choice, never a default that destroys.
   - After the commit the adapter reads the result back and checks the counts of notes and files. The success message is shown only then, and it states what was imported, what was quarantined and what was skipped. On any failure the user sees what happened and what state the data is in.
   - Every backup version has a fixture and a full-restore test (ADR-0011).


## Consequences

- Undo/redo, the queue, shortcuts and the palette share one mechanism, and each can be tested without the editor UI.
- The six paths above need adapter changes, not only routing, and each needs a failing-first test: failed first read (probe from the inventory), two tabs writing, a failing step in erase, a closed tab during attach, a bad-shape load, and an import whose note write fails after the bytes landed.
- Every other existing mutation path is already complete-or-nothing on disk and only needs routing. Each must be moved behind the dispatcher before undo can be trusted. A path left outside it will not be undoable, and the review check is the only guard.
- Per-command inverses must be tested: apply, then undo, then compare to the original state byte for byte. Commands without an exact inverse use snapshots, and the test says which.
- Large notes: a snapshot costs memory. Snapshots are of the affected block, not the note, wherever the command allows it.

## What this does not decide

- Whether history is persisted across reloads (not in Phase 1B).
- The queue format or retry policy (ADR-0013).
- Collaborative undo (section 14 is future).
- The extension API for third-party commands (section 18).
