# ADR-0024: Spaces are separate workspace records, not a filter over one notebook

- Status: proposed.
- Date: 2026-12-06
- Relates to: ADR-0012 (local persistence and the stores table), ADR-0012 amendment 1 (the settings record and its mirror), ADR-0014 (the dispatcher and the single undo history; in review, not in this tree), ADR-0020 (the token layer, unaffected; not written yet), and the backend's `workspaces` table.
- Does not change: the note model, the markdown grammar, the renderer, the find engine, the attachment bytes, or the shape of a note id.

## Context

A person keeps several separate spaces, each with its own folders, notes and references, creates as many as they like, and switches between them. That is the request. It is a data-model change because today there is exactly one notebook.

What exists now:

- One IndexedDB database, `mindcraft`, at version 2, with two stores: `docs` (keyPath `key`) and `settings` (`lib/store.ts:18-20`; the version is the `DB_VERSION` constant at `:18`).
- One record in `docs` under the key `workspace`, holding `{ notes, folders }` (`lib/store.ts:22`, `:25`). Every note of the notebook is in that one value.
- Every surface takes a `notes: Note[]` and knows nothing about where it came from: `backlinks` and `findByTitle` (`lib/notes.ts:15-23`), `outboundLinks` and `unlinkedMentions` (`lib/link-panels.ts:13`, `:39`), `runSearch` (`lib/search.ts:60`), the graph model (`lib/graph.ts:120-139`), the daily note (`components/App.tsx:704-707`), the palette (`components/App.tsx:788-802`), the trash, the revisions panel.
- Revisions live under `revisions:<noteId>` keys in the same store (`lib/revisions.ts:20`); attachment bytes live in a second database, `mindcraft-files` (`lib/attachments.ts:5`), keyed by attachment id.
- The backend already has the concept: `Workspace` with `id: uuid.UUID` (server default `gen_random_uuid()`), `name`, `owner_id`, `settings: JSONB` and `deleted_at` (`services/api/api/db/models.py:38-47`), and a `Membership` row per person with a role of owner, editor or viewer (`:49-61`). Spaces must be built on that concept, with an id of the same shape, so the later sync does not have to reconcile two notions of a container.

## Options considered

1. **One record, a `spaceId` on every note, folders keyed by space, and a filter in every reader.** Rejected. Every function that takes `notes` would need a filter, and the ones that forget are exactly the ones nobody looks at: a graph with another space's notes, a search result from a space you are not in, a backlink that crosses. It is also the option that makes the note model carry a field the backend will own later.
2. **One record per space.** The `docs` store already keys by a string, so a space is `workspace:<spaceId>`, each holding exactly the `{ notes, folders }` shape that exists today. Chosen.
3. **One IndexedDB database per space.** Rejected: attachments already live in their own database, `clearDocs` and the purge walk one database (`components/App.tsx:1018-1048`), and a database per space would multiply the open/close, blocked-tab and upgrade paths by the number of spaces.
4. **A space as a saved filter over one notebook.** Rejected: it is not what was asked. A filter cannot give two spaces two notes with the same title, and it makes deleting a space a bulk edit rather than a container operation.

## Decision

### A space is a record, and its id is a UUID

- A space is `{ id, name, created, deletedAt? }` in an index record, plus its own `workspace:<id>` record holding `{ notes, folders }`.
- `id` is a UUID v4, generated with `crypto.randomUUID()` (falling back to a `crypto.getRandomValues` v4 when the API is missing). It is the same shape as the backend's `workspaces.id`, so a space created offline can be adopted by the server later without a remap. Note ids keep their own shape (`uid()`, `lib/notes.ts:12`) and are untouched; the server's external-id path is what will map those.
- The index record lives in `docs` under the key `spaces` and holds `{ spaces: SpaceSummary[], schemaVersion }`. There is no new object store, so **the database version stays 2** and no device sees an upgrade transaction. That is deliberate: an upgrade path is the riskiest thing a local-first app can add, and this feature does not need one.

### Scoping is by construction, not by a filter

- The app loads one space's record and hands its `notes` to everything, exactly as it does today. Search, the graph, backlinks, the outbound panel, mentions, the outline, the trash, the palette's note list, the daily note and the revisions panel are scoped because they only ever see one space's array. No reader grows a filter, and no reader can forget one.
- `folders` is per space, inside the space's own record. Tags are derived from notes and are therefore per space.
- The **daily note is per space**: `openDaily` finds or creates today's note in the current space's array, so "today" in Work and "today" in Home are two notes.

### Switching

- Switching flushes the write queue, drops the autosave timer, loads the other record, and only then replaces the in-memory workspace. A pending write must land in the space that produced it, not in the one that is now on screen.
- **The undo history is cleared on a switch.** History entries carry note ids and whole bodies; applying an inverse against a different space's array is either a silent no-op or, worse, a snapshot restore that re-adds a note into the wrong space. Per-space histories are a later option, not this batch. The session gains one small method for this, `clearHistory()`; it does not exist yet (`lib/commands/session.ts:52-67`, `:69-140` has no way to clear the history today, and this batch adds it). The UI says the history is per space rather than pretending otherwise.
- The last space is remembered in `settings.currentSpaceId`, validated on load against the index. A missing, unknown or corrupt value falls back to the first space and never blocks the boot: a preference is not a reason to refuse a notebook. The field does not exist yet either: `lib/settings.ts` carries `SETTINGS_SCHEMA_VERSION = 2` at `:19`, and this batch moves it to 3 with `currentSpaceId` added to the record.
- The control is a switcher in the sidebar header on a desktop and a row in the More screen on a phone, plus a `space.switch` entry in the palette. None of these is built. They are palette entries, not dispatcher commands: a space operation changes which notebook is loaded, not the notes inside one, and the dispatcher's history is per note (ADR-0014), so putting it there would offer an undo that re-creates a container while the person is looking at another. One keyboard binding, `Mod+Shift+O`, to be added to `BINDINGS` (`lib/commands/keymap.ts:44-56`) and to `REBINDABLE` (`:111-117`), because a person who uses spaces all day should not have to aim at a control. No existing binding uses `O`.

### Cross-space links do not resolve

A `[[link]]` in one space that names a note in another stays unresolved: the plain text with the `missing` class, exactly as a link to a note nobody has written yet. The trade-off is stated rather than hidden:

- **For:** a link that crosses spaces would make backlinks, the graph and rename cross them too, and "separate groups" would stop meaning separate. Two spaces may legitimately hold two notes with the same title, and a cross-space resolver would have to pick one.
- **Against:** a person who moves a note from one space to another leaves a link that used to resolve and now does not, and the link panel says "not written yet", which is now ambiguous between "never written" and "written elsewhere".
- **Not in this batch:** a hint that says a note with that title exists in another space. It leaks a title across a boundary the feature exists to draw, and it needs its own decision.

### Settings and theme are global

Theme, accent hue, font sizes, line width, monospace choice, hotkeys and the find bar's defaults are about the person and the device, not the notebook. A person switching to another space must not lose their theme, and the app must not carry five copies of the same preferences.

`currentSpaceId` lives in the same record, because it is a property of the device's use, not of a space.

The rule for later: anything that would *sync* belongs to the space (the backend's `Workspace.settings` JSONB exists for that), and anything that describes this device stays global. Stated now so the boundary is not invented twice.

### Deleting a space is soft, and it is recoverable

- Deleting a space stamps `deletedAt` on its summary, leaves its record untouched, and switches to another space if the deleted one was current. It disappears from the switcher and from every surface, and it appears in a "Deleted spaces" list with a restore action.
- **The editor moves to the remaining space, and a note from the deleted space closes.** Switching to the other space replaces the in-memory workspace with that space's array, so the note that was open is not in it any more; the editor returns to the note list rather than showing a note that no loaded space holds. It is not saved anywhere first: the space's record still holds its last committed text, and the delete does not touch it, so the note is intact when the space is restored. What the person loses is the unsaved keystrokes in that editor, which is the same thing they lose on any switch, and the delete's confirmation says a note open from that space will close.
- The last remaining space cannot be deleted: the app always has one, so there is always somewhere for the editor to land.
- A restore clears the stamp and the record is exactly what it was, because nothing was rewritten.
- A permanent purge of a deleted space is a separate, deliberate action that removes the record and its `revisions:*` keys, and it names how many notes it is destroying.
- Attachments are **not** deleted with a space: their bytes may be referenced from another space, and the app has no reference counting. A space delete therefore does not free attachment bytes; that is a garbage-collection question for later, and it is written down here so nobody assumes the space boundary reclaims disk.

### Backup moves to version 5

- `Backup` becomes `{ app, version: 5, exported, spaces: [{ id, name, created, deletedAt?, notes, folders }], files, revisions, settings }`. `BACKUP_VERSION` (`lib/backup.ts:24`) becomes 5; it is 4 today.
- A version 4 or earlier file, which has no spaces, imports into the **current space**, with today's merge rules: notes are added, a repeated id is kept as a copy under a new id and a title marked `(Imported copy)`, and a repeated title is kept as it is. Those rules are `adoptIncoming` (`lib/notes.ts:347-414`), reached from the import with the duplicate policy `keepDuplicateIds` (`lib/backup.ts:151`). That is the least surprising behaviour for the single-space person who has such a file.
- A version 5 file restores each space it carries: a space with a known id merges into that space; an unknown id creates it. `currentSpaceId` is exported but **not applied on import**: a restore must not move the person to a different space than the one they are working in.
- A file with a version the build does not know is refused with a message, never partially imported. The importer's `ParsedBackup.version` union (`lib/backup.ts:62`) is what enforces that today, together with the refusal at `:123-128`; it must be widened to 5 and must keep refusing 6.

## Consequences

- Every existing note ends up in a default space named "Notes": migration writes `workspace:<newId>` with the **exact bytes** of the old `workspace` value, verifies by reading it back and comparing (the discipline `lib/migrate.ts` already follows for the localStorage move, `sameWorkspace` at `lib/migrate.ts:64`), and only then deletes the old key. A migration that cannot be verified is reported, never assumed.
- Migration is idempotent: if the index exists, nothing is written; if a record exists without an index entry, it becomes a space named "Recovered" rather than being hidden.
- The app's data footprint grows by one index record and one record per space, and shrinks by the old `workspace` key.
- `clearDocs` (erase-all) erases every space whether it knows about spaces or not: it is `store.clear()` on the whole `docs` store (`lib/store.ts:216-218`), so space records go with the notes. Its confirmation must say so. The read-back that decides whether the purge finished reads only the legacy key today (`components/App.tsx:1048`); it must read the index and every `workspace:*` key instead, because the legacy key no longer exists after the migration and the current read would report nothing left no matter what survived.
- Two spaces mean two records, and the write queue stays single and global: one device commits in one order, and a switch drains the queue before loading the other record, so two spaces' writes cannot interleave.
- A person who downgrades to a build without spaces sees an empty notebook, because the old build reads only the `workspace` key. The data is intact under `workspace:<id>` and a newer build finds it again. That is stated in the release note rather than solved with a mirror record, because a mirror is a second copy that can diverge.

## What this does not decide

- Per-space permissions, sharing, membership or roles. The backend has them; the local app is one person's device.
- Sync: which space syncs when, and how a conflict between two devices resolves.
- Per-space settings, beyond the rule above about what would sync.
- Cross-space search, a combined graph, or moving a note between spaces (a move is a copy-and-delete across two records, and it needs its own reasoning about links and revisions).
- Attachment garbage collection.
- Whether the switcher ever becomes a sidebar list with counts and colours.
