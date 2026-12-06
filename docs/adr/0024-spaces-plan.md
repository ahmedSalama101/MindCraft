# Spaces: implementation plan

Companion to ADR-0024. Read against `main` at `6e1cd23`. Docs only: nothing implemented, and every line number below was checked against that commit.

## The shape in one paragraph

A space is a UUID and a name in an index record under the `docs` key `spaces`; its notes and folders live in their own record under `workspace:<id>`, in exactly the `{ notes, folders }` shape that exists today. The app loads one space at a time and hands that array to every surface, so scoping is by construction. No new object store, so the database stays at version 2 and no device sees an upgrade.

## Files and lines

| File | Lines | What changes |
| --- | --- | --- |
| `lib/spaces.ts` | new | `Space`, `workspaceKey(id)`, `newSpaceId()` (UUID v4 with a `getRandomValues` fallback), `readSpaces`/`writeSpaces` for the index, `ensureSpaces()` (the migration), `validateSpaces`. Pure except for the store calls it makes. |
| `lib/store.ts` | `:18-25` | `SPACES_KEY = "spaces"`; `workspaceKey(spaceId)`; `WORKSPACE_KEY` stays as the **legacy** key name the migration reads and deletes, so nothing silently writes to it again. |
| `lib/migrate.ts` | `:84`, `:112`, `:118`, `:157`, `:153` | The localStorage import reads and writes `WORKSPACE_KEY` at `:84`, `:112`, `:118`; it targets the default space instead, so `ensureSpaces()` must run before its result is used. `clearAllStored` (`:153-160`) deletes the workspace document: it keeps deleting the legacy key and must not be the path that erases a space. |
| `lib/startup.ts` | `:10-53` | `decideStartup` (`:31`) gains a step that resolves the space list and the current space, and returns them alongside notes and folders. A failure to read the index is a failed start, not an empty notebook. |
| `lib/settings.ts` | `:19`, `:26-80`, `:135` | `currentSpaceId: string` with a default of `""`; `validateSettings` (`:135`) maps an unknown or missing id to `""` and the caller resolves `""` to the first space. `SETTINGS_SCHEMA_VERSION` (`:19`, 2 today) goes from 2 to 3; the existing stale-record rewrite (`stale` computed at `:249`, `readAndMigrateSettings` at `:257-270`) upgrades a version 2 record in place, so this needs no migration code of its own. |
| `components/App.tsx` | `:209` | `readDoc<Workspace>(workspaceKey(spaceId))`. |
| `components/App.tsx` | `:289`, `:313` | autosave writes the space the state belongs to, captured when the timer is set, not read when it fires. |
| `components/App.tsx` | `:534` | the assist compare-and-set targets the space the note came from, not the current one. |
| `components/App.tsx` | `:883`, `:951` | import writes into the current space. |
| `components/App.tsx` | `:1035`, `:1048` | The purge itself already empties the whole `docs` store through `clearDocs()` (`:1035`), so space records go with the notes; the confirmation text says "every space". The read-back at `:1048` reads only the legacy key, which no longer exists after the migration, so it would report nothing left no matter what survived: it must read the index and every `workspace:*` key from `docKeys()` (`lib/store.ts:220`) and count them. |
| `components/App.tsx` | `:190-203` | The session is created in a `useMemo` with an empty dependency array (`:202`) and reads state through `workspace.current`, so a switch has to clear its history and reset `workspace.current` rather than rely on a new session being created. |
| `components/App.tsx` | `:788-802` | Palette entries: switch, create, rename, delete, restore. These are navigation and container operations, not dispatcher commands (see below). |
| `lib/commands/session.ts` | `:52-67`, `:69-140` | `Session` gains `clearHistory(): void`, which resets the closure's history to `createHistory(options.cap)`. It is four lines and it is the only way to make "undo does not cross a switch" true: recreating the session instead would leave every consumer that captured it (the keydown effect's dependency list at `components/App.tsx:776`, the palette actions at `:788+`) holding a dead reference within the same tick. |
| `components/SpaceSwitcher.tsx` | new | The control: a header switcher on a desktop, a row in the More screen on a phone. |
| `lib/commands/keymap.ts` | `:44-56`, `:111-117` | `space.switch` bound to `Mod+Shift+O` with context `always` (no existing binding uses `O`, and the palette's `Mod+K` and find's `Mod+F` are the nearest neighbours) and added to `REBINDABLE` so it can be changed like the others. |
| `e2e/helpers.ts` | `:40-71`, `:72-83`, new helpers | `readWorkspace` reads `tx.objectStore("docs").get("workspace")` at `:54` and falls back to `{ notes: [], folders: [] }` at `:57`. After the migration that fallback is the answer for every call, so the whole existing suite would assert against an empty workspace and some of it would pass: it must resolve the space id from the index (first space by default) and take an optional id for the space tests. New helpers: seed a second space, switch by the control and by the shortcut, read the index record. |
| `lib/backup.ts` | `:10-24`, `:62-84` | `version: 5`, `spaces[]`, the import rules, and `ParsedBackup.version` (`:62`) widened to `1|2|3|4|5` while the refusal at `:123-128` still rejects 6. |

## The migration, step by step

The order is the design. The index is written **first**, so the default space's id is stable across retries; the copy is idempotent; the old key is deleted only after a verified copy.

1. Read `spaces`. If it parses and has at least one live space, stop.
2. Read the legacy `workspace` record. If it is absent, the notebook is empty: the default space is created with `{ notes: [], folders: [] }`.
3. Generate the default space id (UUID v4) and write the index: `{ spaces: [{ id, name: "Notes", created }], schemaVersion: 1 }`.
4. If `workspace:<id>` already exists and deep-equals the legacy value, skip to 6 (a retry after a partial run).
5. Write `workspace:<id>` with the legacy value **verbatim**, read it back, and compare with `JSON.stringify` equality, the same prove-it-then-delete discipline `lib/migrate.ts` already uses for the localStorage move (`sameWorkspace`, `lib/migrate.ts:64`).
6. Delete the legacy `workspace` key. If step 5 did not verify, leave it and report a failed migration; the next start retries.
7. Scan `docKeys()` (`lib/store.ts:220`) for any `workspace:*` key the index does not know about, and append it as a space named "Recovered". This is the orphan path: a record written by a build that crashed between steps, or by a future build writing a space this one has never heard of. It is never hidden.

## Space operations do not go through the note command layer

`space.create`, `space.rename`, `space.delete` and `space.restore` change which notebook is loaded, not the notes inside one. The dispatcher's state is `{ notes, folders }` and its history is per note, so a space operation in that history would produce an "undo" that re-creates a container while the person is looking at another one. They are store-level operations with their own confirmations, the same category as import and erase-all. `space.switch` is a palette item and a keybinding, not a command.

## Ordered steps

| # | Step | Size | Green alone because |
| --- | --- | --- | --- |
| 1 | `lib/spaces.ts`, `SPACES_KEY`, `workspaceKey()`, `ensureSpaces()`, unit tests. Not wired into startup yet: the module is dead code in this step, which is what lets the migration be proven before anything depends on it. | M | Nothing calls it, so no surface changes. |
| 2 | Wire it: startup runs `ensureSpaces()` before `decideStartup` reads, App reads and writes through `workspaceKey`, the erase-all read-back reads the index and every `workspace:*` key, `settings.currentSpaceId` resolves to the first space, and `e2e/helpers.ts:40-83` resolves the space before it reads. Still one space. | M | No visible change, but this is the step where the suite's meaning depends on the helper change landing with it: the key moves, so a helper left reading `workspace` would make every existing assertion vacuous. |
| 3 | Switching: flush the queue, drop the timer, `clearHistory()`, load the record, replace `workspace.current`. Switcher control (desktop and phone), palette entries, `Mod+Shift+O`. | M | A second space can now be created and switched to by hand and by keyboard. |
| 4 | Create, rename, soft-delete, restore, the "Deleted spaces" list, and the editor-closes case on delete. | M | Independent of backup; the delete path is testable without one. |
| 5 | Backup version 5, the import rules, and the refusal of an unknown version. | M | Round-trips on its own; needs 4 only to have two spaces to write. |
| 6 | Cross-surface pass: scoping tests, phone layout, RTL, and the erase-all wording. | S | Nothing new, everything proven. |

The migration cannot be split across steps 1 and 2: the moment `ensureSpaces()` runs, the legacy key is gone, so the read switch and the e2e helper have to land with it. That is why step 1 ships the module unwired and step 2 is the one that flips it.

## Failure modes, named

1. **A note with no space.** A record under a key the index does not list, or a crash between writing the index and copying. Handled by the retry in steps 4-6 and by the "Recovered" scan; the failure it replaces is a notebook that looks empty while its bytes sit one key away.
2. **A link that used to resolve and now does not.** Stated in ADR-0024 as the accepted trade-off: it renders as an unresolved link, and the links panel says "not written yet", which is now ambiguous between "never written" and "written in another space". The test asserts the link renders unresolved and that no cross-space title appears anywhere in the UI.
3. **A graph, search or palette showing another space's notes.** Impossible by construction, which is exactly why the test must prove it after a switch rather than before: switch spaces and assert that no id from the other space appears in the graph model, the search results, the palette list, the trash or the daily note lookup.
4. **A backup that loses the space on restore.** Version 5 carries spaces; a version 4 file lands in the current space; a version 6 file is refused whole. The round-trip test writes two spaces, erases the device, restores, and compares both spaces byte for byte.
5. **A rename that rewrites a link in the wrong space.** The rename rule (`renameLinks`, `lib/links.ts:195-208`) runs on the current space's array only. The test that matters is two spaces each holding a note called "Ideas": renaming in one must leave the other's links untouched, with a switch between the two renames.
6. **A write landing in the wrong space.** The autosave is on a 250 ms debounce (`components/App.tsx:313`) and the assist path does a compare-and-set (`:534`). Both must capture the space id when they are created, not read the current one when they run, and a switch must flush the queue first. The test: type, switch immediately, and assert the keystroke is in the first space and the second is unchanged.
7. **Undo across a switch.** Cleared on switch, by decision, through the new `Session.clearHistory()`; the session object itself stays the same one, because everything from the palette actions to the keydown effect already holds it. The test asserts the undo button is disabled after a switch and that the previous space's note is unchanged.
8. **A note open from a deleted space.** Deleting the current space switches to another one, so the open note is not in the loaded array any more and the editor returns to the note list rather than showing a note no loaded space holds. The record is untouched by the delete, so the note comes back intact on restore; the unsaved keystrokes in that editor do not. The confirmation says a note open from that space will close. The test: open a note, delete its space, assert the note list is shown and that no write lands in the remaining space.
9. **Two spaces, one attachment.** Bytes are shared, so a space delete does not free them. Stated, not solved.
10. **Downgrade.** An older build reads only `workspace` and shows an empty notebook while the data sits under `workspace:<id>`. Stated in the release note; the escape is a backup.
11. **A corrupt or unknown `currentSpaceId`.** Falls back to the first space and boots. A preference must never be a reason to refuse a notebook.
12. **Two spaces holding the same note id.** Revision logs are keyed `revisions:<noteId>` (`lib/revisions.ts:20`), so restoring one backup into two spaces gives two notes that share one version history, and "restore this version" in one space could bring back text written in the other. Stated, not solved: the fix is a `revisions:<spaceId>:<noteId>` key, which orphans every existing log and needs its own migration. The test documents the current behaviour so a later change to it is deliberate.
13. **A test helper that quietly reads the wrong record.** `readWorkspace`'s empty fallback (`e2e/helpers.ts:54-57`) turns "the device holds nothing" into the answer for every assertion once the key moves. This is the failure the suite exists to catch, arriving inside the suite: the helper must resolve the space before any test is trusted.

## Tests that must go red first

**Unit, `lib/spaces.test.ts`**
- A store holding `workspace` with three notes: after `ensureSpaces()`, the index has one space, `workspace:<id>` deep-equals the old value, and the legacy key is gone.
- Running it twice produces one space and no second copy.
- A copy that throws leaves the legacy key in place, writes no index entry that points at nothing, and the next run completes.
- A `workspace:*` key absent from the index appears as "Recovered" with its notes intact.
- An empty store produces one empty default space.
- `currentSpaceId` validation: unknown id to `""`, missing to `""`, and the caller's resolution to the first space.

**Unit, `lib/backup.test.ts`**
- Two spaces export as version 5 with both records.
- A version 4 file imports into the current space with today's duplicate rules.
- A version 6 file is refused and nothing is written.

**e2e, `spaces.spec.ts`**
- Create a space, switch, and the note list, search, graph and palette contain only that space's notes; switch back and the first space's notes are there.
- Reload: the last space is restored.
- The shortcut switches spaces while the cursor is in the editor, and a rebound shortcut still does.
- The helper is honest: after typing in the second space, `readWorkspace` returns the second space's notes, so a later assertion cannot pass by reading the wrong record.
- Delete a space: its notes leave every surface; restore brings them back byte for byte.
- Delete the space holding the note that is open: the editor returns to the note list, and nothing is written into the space that remains.
- Two spaces with a note called "Ideas": a rename in one leaves the other's links untouched.
- The daily note in two spaces is two notes.
- Type, switch immediately, and the keystroke landed in the first space.
- Undo is disabled after a switch.
- Erase-all removes every space and says so.

**Mobile, `mobile.spec.ts`**
- The switcher is reachable from the More screen at 390 px, the space list is scrollable, and switching with the on-screen keyboard open does not leave the editor focused on the old space's textarea.

## What stays out of this batch

Per-space settings, moving a note between spaces, cross-space search, a combined graph, per-space permissions, sharing, sync, and attachment garbage collection. Each is named in ADR-0024's closing section so it is not quietly invented later.
