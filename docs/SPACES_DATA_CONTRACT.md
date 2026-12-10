# The spaces data contract

What the surface builds against. Companion to ADR-0024 (`docs/adr/0024-spaces.md`), which decides
*why* a space is a record; this file says exactly what the data layer gives a caller, what it refuses,
and what the caller owes it in return. Read-only for anyone not changing `lib/spaces.ts`,
`lib/backup.ts` or `lib/restore.ts`.

Everything here is implemented and tested: `lib/spaces.test.ts`, `lib/backup.test.ts`,
`lib/restore.test.ts`.

## 1. What a space is

```ts
type Space = { id: string; name: string; created: number; deletedAt?: number };
type SpacesIndex = { spaces: Space[]; schemaVersion: 1 };
```

- The index is one record in the `docs` store under the key `spaces`.
- A space's notebook is a second record under `workspace:<id>`, in exactly the shape the single
  notebook always had: `{ notes: Note[], folders: string[] }`.
- No new object store, no database upgrade. The database stays at version 2.
- `id` is a UUID v4, the same shape as the backend's `workspaces.id`, so a space made offline can be
  adopted by the server later without a remap.
- `deletedAt` is a soft delete. The record is not read, written or touched by a delete.
- A name is cleaned on the way in (`cleanSpaceName`): control characters out, whitespace collapsed,
  trimmed, at most 60 characters. An empty name is refused, never invented. Two spaces may share a
  name: nothing resolves a space by name.

## 2. What belongs to a space, and what belongs to the account

Per space, because it is content:

| Thing | Where it lives | Why nothing can leak |
| --- | --- | --- |
| notes, folders | `workspace:<id>` | one record per space |
| tags | derived from notes (`tagsIn`, `tagCounts`) | derived from the loaded array |
| links, backlinks, mentions | derived from notes (`scanLinks`, `linkTargets`, `backlinks`) | derived from the loaded array |
| graph | derived from notes (`buildGraph`) | derived from the loaded array |
| search | `runSearch(notes, q)` over the loaded array | derived from the loaded array |
| trash | notes with `deletedAt` inside the loaded array | inside the loaded array |
| daily note | a note in the loaded array | inside the loaded array |
| version history | `revisions:<noteId>` in `docs` | keyed by note id, so a note id that exists in two spaces shares one log — see §9 |

Per account (the device, not the collection): theme, accent hue, interface and editor font sizes, line
width, monospace choice, hotkeys, the editor's defaults and feature toggles, and the current-space
pointer itself. They live in the settings record (`lib/settings.ts`), which the space never touches.

The rule for anything added later: if it would sync with a server it belongs to the space; if it
describes how this device looks and behaves it belongs to the account. A setting that is about the
content of a collection (a default folder for the daily note, say) goes in the space's own record.

**Bookmarks are notes in a folder, so they are already per space.** The Bookmarks pane that lands with
the design branch is `live.filter((note) => note.folder === "Bookmarks")` over the loaded notebook, and
"Save a link" makes a note in that folder whose content starts with the URL. It keeps no list of its
own. So the list is the space's note array, the folder is named by the space's own notes (the app's
folder list is the space's stored folders plus the folders its notes name, `allFolders` in
`components/App.tsx`), and the URL is that note's content: nothing has to move into the space record,
and there is no bookmark data to migrate. The cost of the convention is that the pane is only as good
as the folder name. Renaming or deleting the folder empties it, and a bookmark note moved out of the
folder leaves the list. That is a surface question, not a data one, and `lib/spaces.test.ts` holds the
isolation test.

**Folder colours are the one exception, and it is a real one.** The design branch keeps
`folderHues: Record<string, number>` in settings, keyed by folder name, because settings already travel
in the backup. Folders are content, so by the rule above a folder's colour belongs to the space. Keyed
by name in settings, a colour set on a folder in one space paints the folder of the same name in every
other space, and changing it in one changes it everywhere, including that folder's nodes in the graph.
No note is damaged and nothing is lost, so this is a colour that can be shared, but it is the boundary
leaking and it should be decided rather than inherited. The fix is a `folderHues` map inside
`workspace:<id>`, which is a change to the design branch's own storage and not to this one.

**A favourite is on the note.** `Note.favouritedAt` is the moment a note was favourited, so it is per
space for the same reason the note is, it survives a rename (a rename rewrites titles and links, never
the record), it survives being carried to another space, and it travels in a backup with the note it
belongs to rather than in a list of ids that can drift from the notes it names. A trashed note keeps the
mark on its record and is left out of the list until it comes back, at the moment it had. The surface
reads it with `isFavourite` / `favouriteAt` / `favouriteGroups` from `lib/favourites.ts` and changes it
with `toggleFavourite` / `favouriteNote` from `lib/commands/note-commands.ts`; the section a row lands in
is display only, decided by `isBookmark`.

## 3. The API

All of these live in `lib/spaces.ts` unless stated. Each returns a union: `status: "ok"` shapes carry
data, `refused` carries a sentence for the person, `failed` carries the storage sentence the save
banner already knows how to show. Nothing throws at the caller.

```ts
listSpaces(): Promise<{ status: "ok"; live: Space[]; deleted: Space[] }
                        | { status: "absent" } | { status: "invalid"; problems: string[] }>

createSpace(name: string, now?: number): Promise<{ status: "created"; space: Space; spaces: Space[] }
                                                   | SpaceRefusal | SpaceFailure>

renameSpace(id: string, name: string): Promise<{ status: "renamed"; space: Space; spaces: Space[] }
                                                | SpaceRefusal | SpaceFailure>

deleteSpace(id: string, now?: number): Promise<{
  status: "deleted"; space: Space; spaces: Space[];
  currentSpaceId: string;   // the space to open next; unchanged unless the deleted one was current
  switched: boolean;        // true when the deleted space was the current one
  pointerSaved: boolean;    // false when the pointer could not be written; harmless, see §5
} | SpaceRefusal | SpaceFailure>

restoreSpace(id: string): Promise<{ status: "restored"; space: Space; spaces: Space[] }
                                 | SpaceRefusal | SpaceFailure>

loadSpace(id: string): Promise<{ status: "loaded"; space: Space; notes: Note[]; folders: string[];
                                 repairs: NoteRepairs } | SpaceRefusal | SpaceFailure>

switchSpace(id: string): Promise<{ status: "switched"; space: Space; notes: Note[]; folders: string[];
                                   repairs: NoteRepairs; remembered: boolean }
                                | SpaceRefusal | SpaceFailure>

openCurrentSpace(): Promise<{ status: "ready"; index: SpacesIndex; space: Space; notes: Note[];
                              folders: string[]; repairs: NoteRepairs } | SpaceRefusal | SpaceFailure>

currentSpaceOf(index: SpacesIndex): Promise<string>   // the remembered id, resolved against the index
rememberSpace(id: string): Promise<boolean>           // never throws; false means it was not saved
writeMirror(notes: Note[], folders: string[]): Promise<boolean>              // the record an older build reads
mirrorCurrentSpace(): Promise<boolean>                                       // rewrite it from the open space
saveSpaceNotes(spaceId, doc, delayMs?): Promise<void>                        // the record now, the mirror after the delay
flushMirror(): Promise<boolean>                                              // write a pending mirror now
cancelMirror(): void                                                         // drop a pending one
mirrorOnHide(hosts?): () => void                                             // pagehide + visibilitychange listeners
cleanSpaceName(raw: unknown): string
MAX_SPACE_NAME = 60
```

Rules the caller can rely on:

- **`createSpace` does not switch.** Which notebook is on screen is the surface's decision; a create
  that also switched would move a person out of what they were writing.
- **`deleteSpace` refuses the last live space.** The app always has one, so the editor always has
  somewhere to land.
- **`deleteSpace` twice is one delete**, with the stamp it already had.
- **`restoreSpace` clears the stamp and changes nothing else.** The notebook is byte for byte what it
  was, because the delete never rewrote it.
- **`switchSpace` loads first, then remembers.** A switch that opens the right notebook is a success
  even when the pointer could not be written (`remembered: false`).
- **A space with no record is an empty notebook, not an error.** A space exists before anything is in
  it.
- **A damaged index is refused, never rebuilt.** `invalid` and `absent` are different answers, and a
  damaged list is never replaced with a fresh one.

## 4. What a switch means for the surface

`switchSpace` does the data half. The surface owns the rest, and this order is not optional:

1. **Flush the write queue and drop the autosave timer.** A pending edit must land in the space that
   produced it. `lib/write-queue.ts` is the queue; the timer is the 250 ms debounce.
2. **Clear the undo history.** Entries hold note ids and whole bodies from the space being left;
   applying one against another space is a silent no-op at best. The session needs a `clearHistory()`
   method for this (ADR-0024).
3. **Close the note that is open.** It is not in the array that is arriving. The editor returns to the
   note list rather than showing a note no loaded space holds.
4. **Load and replace the state.** `switchSpace` gives `notes` and `folders`; replace both, not one.
5. **Report what the load repaired.** `repairs` is non-zero when the record had to be fixed (a note
   with no title, a duplicate id, a note past the warning limit). Say so; do not drop it.

Deleting the current space is the same sequence with the space that `deleteSpace` returns as
`currentSpaceId`. The confirmation says a note open from that space will close, and that unsaved
keystrokes in it are lost — the record still holds the last committed text, so the note is intact
when the space is restored.

## 5. The current-space pointer

`settings.currentSpaceId` (settings schema 4) is the id the device had open. It is resolved against the
index on every read:

- a live space with that id opens;
- a missing, unknown or deleted id opens the first live space.

A preference is never a reason to refuse a notebook, so `openCurrentSpace` never fails because of the
pointer. The pointer is written by `rememberSpace`, which never throws: if the settings record cannot
be written, the switch still opened the right notebook and the next start falls back to the first
space. A stale pointer is therefore harmless, and a `pointerSaved: false` on a delete is not an error
to report to the person.

## 6. Links, embeds and other spaces

A wikilink or an embed resolves **inside its own space only**. The resolver is `findByTitle` against
the loaded array, and the renderer draws an unresolved link as `class="wikilink missing"` and an
unresolved embed as `embed-missing` — the same as a link to a note nobody has written.

A link to a note that exists in another space is therefore **missing**, deliberately. The trade-off
is stated in ADR-0024: a cross-space resolver would have to pick a note when two spaces hold the same
title, and it would drag backlinks, rename and the graph across the boundary the feature exists to
draw. The links panel says "not written yet" for a cross-space link, which is ambiguous between
"never written" and "written elsewhere"; a hint that says so is a separate decision and is not built.

## 7. The migration

`ensureSpaces()` runs before the first read on every start (idempotent; a start with nothing to do
writes nothing).

1. The index is written first, so a retry reuses the same space id instead of making a second space.
2. The legacy `workspace` record is copied **verbatim** into `workspace:<id>`, read back, and compared
   by deep equality (object key order does not matter).
3. Only then is the legacy record rewritten as the mirror an older build reads (§7a), marked
   `mirror: true`. It is never deleted.
4. A record under a `workspace:*` key the index does not list becomes a space named "Recovered" with
   its notes intact. It is never hidden.
5. A copy that cannot be proven leaves the legacy key exactly where it is, reports a failed migration,
   and the next start tries again. Nothing is ever deleted that could not be proved copied.
6. Two copies that disagree (an existing space record and a different legacy notebook) stop the
   migration and leave both: neither is provably the newer one.

### 7a. The mirror an older build reads

A build without spaces reads the legacy `workspace` record and nothing else. Deleting it once the notebook
was safely in a space left that build opening on an empty page while every note sat under a key it never
looks at, which is indistinguishable from losing them. So the record is kept as a **mirror of the space
that is open**, and rewritten when that space or its notes change:

- `writeMirror(notes, folders)` writes it, marked `mirror: true`, and `mirrorCurrentSpace()` rewrites it
  from the space the pointer names.
- `saveSpaceNotes(spaceId, { notes, folders })` is what a surface calls instead of writing the space
  record itself. It writes the record now and schedules the mirror for `MIRROR_DELAY_MS` (10s) after the
  last save, so a burst of typing writes the mirror once. `flushMirror()` writes a pending mirror
  immediately, and `mirrorOnHide()` installs the two listeners that call it: `pagehide` on the window and
  `visibilitychange` on the document when it turns hidden. `cancelMirror()` drops a pending mirror without
  writing it, which is what a switch does: the pending document belongs to the space being left.
- One space only, the current one. A copy of every space would be a second notebook that can diverge.
- It is written at four moments: a switch, a delete that moves the pointer, `pagehide` or a turn to
  hidden, and ten seconds after the last save. Plus a start that finds no mirror at all writes one. All of
  them are best effort: a failure here never fails the save, the switch or the start.
- **A start that finds a mirror leaves it alone, even if it is a little behind.** Comparing would mean
  reading the whole notebook on every boot. So a device that crashed inside the ten seconds opens on a
  mirror up to one debounce old until the next save, switch or pagehide brings it forward. That window is
  the price of not paying for the mirror on every save.
- The marker is what keeps it safe. A record **without** it is a notebook an older build wrote, and the
  migration treats it exactly as before. If an older build writes the mirror, the marker is gone, and a
  start that finds that record different from the space it came from refuses rather than picking one. Both
  copies stay on the device.
- Cost: one extra write of the notebook per idle period rather than per save. At 500 notes of about
  1.5 KB the mirror is ~745 KB, written once after a burst instead of on every save; at 2,000 notes ~3 MB.
  A tab closed inside the ten seconds costs at most those ten seconds in the downgrade view, never a note.

The migration does not rewrite note content. It does not touch attachment bytes. It does not apply
the 5,000-note warning limit; a notebook with 5,001 notes migrates with 5,001 notes.

## 8. Backup format 5 and the restore

```ts
type BackupSpace = { id: string; name: string; created: number; deletedAt?: number;
                     notes: Note[]; folders: string[] };
type Backup = { app: "mindcraft"; version: 5; exported: string; spaces: BackupSpace[];
                currentSpaceId: string; files: BackupFile[]; revisions: Record<string, Revision[]>;
                settings: Settings };
```

- `buildSpacesBackup(spaces, revisions, settings, currentSpaceId)` writes version 5.
- `buildBackup(notes, folders, revisions, settings)` still writes version 4. It is the one-notebook
  writer the current export screen calls; a device with one space has one notebook. It is not
  deprecated, and it is not the export a spaces-aware surface should call.
- `parseBackup` reads versions 1–4 and **refuses version 5**, because importing one space out of a file
  that holds several and reporting success would be a partial restore presented as a whole one. The
  spaces-aware surface calls `parseSpacesBackup`, which reads 1–5 and returns `spaces`.
- A version 1–4 file becomes one incoming space with an empty id; the restore lands it in the space
  that is open (or `targetSpaceId`).
- A version 6 file is refused whole, with a sentence.

Before either reader touches anything, the whole file passes `checkBackupFile` in `lib/import-check.ts`
(2026-12-10). It refuses, with one sentence naming the record and the field, and writes nothing:

- a format number that is not a whole number this build writes (`"4"` used to read as version 1, which
  imported the notes and dropped every attached file and all the version history without a word);
- a note, space, file record or saved version whose fields are the wrong type (a note whose `content`
  was a number used to come in as an empty note);
- a record where a note should be, or a space with no list of notes, or a file list that is not a list;
- attachment bytes that are not base64, are shorter than the size the record gives, or exceed
  `MAX_ATTACHMENT_BYTES` (a file cut short mid-copy is the commonest damaged backup there is);
- a file that carries more than `MAX_BACKUP_FILES` attachments or `MAX_BACKUP_SPACES` spaces, or lists
  the same attachment id or the same space id twice;
- contents that contradict the declared format: spaces in a file that says version 4, attached files in
  one that says version 1, history in one that predates it;
- a note larger than `NOTE_CONTENT_LIMIT`, which used to be skipped and reported while the rest of the
  file imported.

A file with **no** format number is read by shape instead (spaces → 5, settings → 4, history → 3,
attachments → 2), so a file that lost only that field keeps its attachments rather than being read as
the oldest format. Two things are still repaired rather than refused, because neither loses a word: a
note with no usable id or no title (both rebuilt, and counted in `repairs`), and the same note id listed
twice (kept as a copy). Preferences that cannot be read never refuse a notebook (ADR-0012 amendment 1).
A note pointing at an attachment the file does not carry still imports, and `missingRefs` counts it:
the device that wrote the file already had that reference dangling.

Restore rules (`restoreSpacesBackup(parsed, { now, targetSpaceId })` in `lib/restore.ts`):

1. **Attachment bytes first.** A file id that is already taken keeps both copies; the notes that came
   with the file are pointed at the copy that arrived with them.
2. **A note that needs a file which could not be read is not written.** If any file referenced by any
   note in the file failed, the whole restore is refused and nothing is written. The bytes this restore
   had already written are taken out again (`removeFile`), so a refusal leaves the device exactly as it
   found it; only ids this restore created are ever removed, never a file that was already there.
   A write that fails at the transaction takes its bytes and its new space entries back the same way.
3. **Then every space record and the preferences in one transaction.** A restore cannot land half of
   itself.
4. **Then the version logs, per note.** One damaged log costs one log, not the restore. A file can only
   write history for a note it brought in.
5. **`currentSpaceId` in the file is not applied.** A restore does not move a person to a different
   space than the one they are in. The report says which space the device ended in.
6. **A deleted space comes back deleted**, and the report says so per space (`deleted: true`), so its
   notes are not silently invisible.
7. **An unknown space id in the file creates that space** with its name, created time and deleted
   stamp. A known id merges into the existing space under the ordinary import rules
   (`adoptIncoming`): a note already here under that id with other text is kept as a copy marked
   "imported copy", and a note the file already put here is not added twice.
8. The report counts what committed, not what the file listed: notes added, brought back from the
   trash, kept as copies, already here, and skipped with the reason.

## 9. Known limits, stated rather than discovered

- **Two spaces, one note id, one history.** Version logs are keyed `revisions:<noteId>`. Restoring the
  same note id into two spaces gives two notes that share one history. Stated in ADR-0024; the fix is a
  `revisions:<spaceId>:<noteId>` key, which orphans every existing log and needs its own migration.
- **Folder colours are keyed by folder name in the settings record**, so one colour serves that folder
  name in every space. Cosmetic, and the fix is a `folderHues` map inside `workspace:<id>`; see §2.
- **A space delete frees no attachment bytes.** Bytes are shared and there is no reference counting. A
  purge is a separate, deliberate action and is not built.
- **A permanent purge of a deleted space is not built.** Delete is soft; the record and its notes stay.
- **Moving a note between spaces is not built.** It is a copy-and-delete across two records with its
  own questions about links and revisions.
- **The downgrade mirror is one space, and an older build's writes are not merged.** See §7a. An older
  build sees the current space and not the others, and if it writes the record the marker is gone, so a
  later start that finds it different refuses instead of choosing. Neither copy is ever discarded.
- **A version 5 backup cannot be imported from the import screen.** The screen calls `parseBackup`, which
  refuses version 5 on purpose (§8), and `parseSpacesBackup` has no screen yet. So the only version 5 file
  a person can make today cannot be read back through the UI. Pre-existing, and not changed by the import
  validation work.
- **Nothing here is wired into a surface yet.** `components/App.tsx` still reads and writes the legacy
  key, so a device running this build alone never runs the migration. The surface change (read and
  write through `workspaceKey`, call `ensureSpaces` before the first read, call the operations above)
  is the next step and is not in this branch.

## 10. When the app will not start: the rescue path

Two states stop the start dead, and both are this contract's own refusals: two different copies of the
notebook (a notebook an older build wrote beside the one in a space) and a space index that does not
validate. Both are honest and both are dead ends for the person holding one notebook on one device. So
`lib/rescue.ts` exists, outside the normal path, callable in exactly the state it is for:

```ts
rescueSurvey(): Promise<RescueSurvey | RescueFailure>
  // copies:   { id, kind: "space" | "legacy", key, name, notes, lastModified, sample: string[2],
  //              attachments: { referenced, missing } }[]
  // archived: { id, name, notes, lastModified, archivedAt, sample }[]   // newest first
  // index: { status: "ok" | "absent" | "invalid", problems: string[] }, conflict: boolean,
  // attachments: { count, bytes }   // every attachment on the device, which a JSON export carries
rescueExport(id, "json" | "markdown"): Promise<{ status: "exported", copy, filename, text, notes } | …>
rescueChoose(id): Promise<{ status: "chosen", spaceId, archived: RescueArchived[] } | …>
rescueRebuildIndex(): Promise<{ status: "rebuilt", spaces: Space[], archived: RescueArchived[] } | …>
rescueIndexState(): Promise<{ status: "ok" | "absent" | "invalid", problems: string[] }>
```

- **The JSON export is a complete format 4 backup**, so it imports through the ordinary import screen with
  its notes, folders and every attachment on the device. The Markdown export is text only, and every
  `attach:` reference is named in the file, with a line saying how many are missing from the device, so
  nothing disappears silently.
- **Nothing is deleted on any path.** A copy that loses a choice is written under
  `archive:<epoch ms>:<key>` byte for byte before any other write, and a damaged index is archived the same
  way. `archived` describes each one, and its `id` is the store key, so `rescueExport(id, …)` reads an
  archived copy exactly like a live one.
- **`rescueSurvey` lists the archive too**, not only the choice that made it. A reload clears whatever the
  screen remembered, so the survey is the only source a Settings section can use to stay on screen while a
  copy is saved. The damaged index record is archived as well but is not listed: it is not a copy of
  anybody's notes and cannot be exported as one.
- **A choice does not depend on an export.** It archives raw records, so it works on a device where the
  other copy cannot be read. It refuses only when the chosen copy itself cannot be read, or while the
  index is damaged (rebuild first).
- **A rebuild merges nothing.** Every readable `workspace:<id>` record gets its own space, and an unmarked
  legacy record becomes a space of its own ("The notebook from before spaces") unless it duplicates one,
  so the person is never asked to choose by a repair.
- After a choice or a rebuild, the legacy record is rewritten as the marked mirror (§7a), so the next
  start does not refuse.

## 11. Two tabs, one space: the merge on write

A save used to write the whole space record from the memory of the tab that saved, so a tab opened before
another tab wrote a note erased that note on its next save. The record's shape did not change; the write did.

- **The record** is still `workspace:<id>` = `{ notes, folders }`, plus one additive field, `rev`: a counter
  that goes up by one on every committed save. A build that does not know it ignores it. `sameNotebook`
  compares notes and folders only, so a revision (or the mirror marker) never makes two copies differ.
- **A tab remembers a base** per space: what it last read or committed (`loadRecord`, and the result of its own
  save). It is memory, not storage.
- **`saveSpaceNotes(spaceId, doc)` is one transaction**: read the record as it is now, decide, write. When the
  record's `rev` is the one this tab committed last, nobody else wrote and `doc` is written as it is (what
  every save did before). Otherwise `mergeNotebooks(base, tab, device)` runs inside the same transaction, so
  what is merged into is what is overwritten. It resolves to `{ notes, folders, merged, conflicts }`: the
  committed notebook, whether it differs from what was sent, and what was in dispute. A tab that never read the
  space has no base and writes its notebook, as before.
- **The rule, per note, by who changed it since the base** (`lib/merge-notes.ts`): only this tab, this tab's
  version (an edit, an addition or a deletion); only the other tab, the device's; both and equal, that one.
  Both edited: the device copy stays in place and this tab's text is saved as a second note,
  "<title> (conflict from another tab)" (no star, no import fingerprint; its id depends only on the note and
  the text, so a retried save does not make another). This tab deleted what the other tab edited: the note
  stays, and the conflict is reported. This tab edited what the other tab deleted: this tab's version stays,
  and the conflict is reported. Folders are a set: this tab's additions and removals apply to the device's
  list. No path drops text; the worst result is a duplicate a person can delete.
- **The tab keeps what was typed while the write was in flight** (`reconcile`): a note changed on screen since
  it was sent keeps the screen's version, everything else takes the committed one, a note the person deleted
  in flight stays deleted, and the next save carries it. One addition: when the committed text of a note is not
  what was sent (the other tab's text won or was merged in) and the person typed on meanwhile, the committed
  text is kept as its own note "<title> (conflict from another tab)" and the typing stays in the note it was
  in. Otherwise the next save would take the typing for an edit on top of the committed text and write over it.
- **Every writer of a space record moves `rev` forward.** The save does; the AI edit (`applyEdit`) does; the
  backup import, `restoreSpacesBackup`, and the rescue writers (`rescueChoose`, the legacy adoption in
  `rescueRebuildIndex`) do through `putRecords(..., { bumpRev: true })`, which reads the stored `rev` and writes
  the next one in the same transaction and reports it, so the writer records that revision as its base
  (`adoptCommitted`). A writer that left `rev` out would send the counter back to zero, and a tab that read the
  revision back afterwards would miss a write another tab made in between; either way a stale tab at that
  number writes over the replacement without merging.
- **The mirror** is written from the committed notebook, not from the one that was sent.
- **Open, other direction:** an older build (before this change) writes the record without `rev`. The next save
  here then starts the counter again at 1, and a tab whose base was at 1 writes without merging. Nothing here
  can fix a build that does not know the field.
- **Open:** the backup import replaces the record from this tab's notebook. A stale tab importing a backup
  does not merge another tab's newer notes into it. The revision stops later saves from overwriting the
  import; it does not make the import itself a merge.
- **Not done here:** a tab does not hear that another tab wrote. It merges the next time it saves. Telling the
  open note it is stale would need a channel between tabs (BroadcastChannel); `feat/cross-tab-writes` has one
  and it is not used.

