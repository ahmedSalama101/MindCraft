# ADR-0012: Local persistence, one IndexedDB record per note

- Status: accepted (owner's delegate, 2026-12-05; this is the supervisor's acceptance on the owner's behalf, not the owner's own). Rule 10 of the migration section was accepted with two conditions, which are written into rules 1 and 11.
- Date: 2026-12-05
- Relates to: ADR-0006, ADR-0008, ADR-0009, ADR-0011, ADR-0014

## Context

Today the whole workspace is one document written as a single IndexedDB put on every edit (debounced 250 ms). That cost grows with the workspace, the first note cannot render until everything has loaded, and two tabs overwrite each other (ADR-0014 path 2). EDITOR_SPEC section 22 makes persistence a replaceable adapter (boundary 8), and section 20 sets performance requirements. The persistence spike measured the alternatives.

## Measurements

Source: the persistence specialist's citable summary (persistence-summary, 2026-12-05), written from its own runs. Raw data is in its persistence-spike.tgz (results/raw/*.json), which I have not opened. Conditions for every number: headless Chrome 157, 1 CPU, 2 GB Linux sandbox, desktop, no CPU throttle, one run per cell so variance is unknown, notes of 2 KB with 5% at 200 KB, 100 awaited edits per cell (30 for the snapshot at 10k). Quota tests use a 64 MB quota override, which is an emulated limit and not a full disk. Nothing was tested on a phone or on Safari.

| Option | Edit p50 / p95 (2k, 5k, 10k notes) | List, warm | Cold first note | Other |
| --- | --- | --- | --- | --- |
| Whole-workspace snapshot (today) | 124/166, 305/343, 611/700 ms | n/a | 77, 177, 319 ms (whole snapshot loads first) | at quota: atomic failure, earlier data intact, but memory keeps the unsaved change, so the UI can show a note that is gone after reload |
| IndexedDB, one record per note, bodies read for the list | 0.3/0.5, 0.4/2.6, 0.8/3.2 ms | 153, 410, 844 ms | not reported | at quota: QuotaExceededError, 994 of 994 earlier notes intact, pending note absent, no partial record |
| IndexedDB, one record per note plus a body-less metadata record in a second store, same transaction (chosen) | 0.4/2.3, 1.1/3.6, 1.1/3.2 ms | 15, 49, 128 ms (cold 16, 60, 95) | 35, 18, 28 ms | no dependency; a second context could open it; quota failure for this variant not run |
| OPFS, one file per note | about 1.1/2.1 to 2.7 ms at every size | 1.5 s, 5.1 s, 7.5 s | not reported | truncate-in-place leaves a torn file at quota; the rename variant fixed it in the test; Chrome-only evidence for move() |
| sqlite-wasm 3.54.1 on OPFS (sahpool) | 1.0 to 1.1 / 3.0 to 3.1 ms | 49, 111, 250 ms (cold 152, 210, 355) | 113 to 136 ms | about 1.5 MB assets and a new dependency; a second context fails after about 48 ms with NoModificationAllowedError; at quota SQLITE_IOERR (code 10), earlier rows intact, pending row rolled back |

Export with today's `buildBackup`, 5k notes: no attachments is fine (0.67 s, 58.5 MB file, 145 MB JS heap, 791 MB browser PSS). With attachments, 50 MB works (1.9 s) and 100 MB works twice (189 MB file, PSS 1.7 GB). The tab crashed at 110, 115, 125, 135, 150 and 250 MB, with no JS error and no file left. So attachments break the export, not notes. The boundary moves with RAM and will be lower on a phone. 10k notes were not exported, because `sanitizeNotes` caps loading at 5000.

Not measured, and not assumed: any phone or iOS Safari run (the brief asked for one and none exists, so every figure above comes from desktop Chrome and whether it holds on a phone is unknown rather than assumed); quota failure for the chosen layout; sizes above 10k notes; run-to-run variance; two tabs writing at once to the chosen layout (only "a second context could open it" was observed, so the multi-tab behaviour is expected, not measured); a version 1 to 2 upgrade on a 10k-note database (nothing about the migration was run). Each is a test required before this ships.

## Options considered

1. Keep the whole-workspace snapshot. Rejected: 611 ms per edit at 10k notes, and everything must load before the first note renders.
2. sqlite-wasm on OPFS. Edits match IndexedDB, but the list is 2 to 3.5 times slower at 10k, cold start is 115 to 135 ms against 28 ms, it adds an asset and a dependency, and a second tab cannot open the database while the first holds it. Opening the app twice is ordinary use, so that is a hard failure in the common case. A worker-based design might fix the lock, but that was not measured, so it stays out.
3. OPFS with one file per note. Rejected: 7.5 s list at 10k.
4. IndexedDB with one record per note and a separate metadata store. Chosen. It needs no new dependency, has no cold-start penalty, has the best list and first-note numbers measured, and ordinary multi-tab behaviour. sqlite's only advantage was list time at the largest size measured, and the chosen layout is within the same order.

## Decision

- Layout, in the existing IndexedDB database (schema version 2). **Every store that can be named today is created in this one upgrade**, because adding a store later forces a version 3 upgrade, which walks into the blocked-upgrade problem of migration rule 5. This table is the single list. A new store needs an amendment here, and the amendment must say why it could not have been listed now.

| Store | Key | Holds | Owner ADR |
| --- | --- | --- | --- |
| `notes` | `id` | the note (content, and the document model of ADR-0008 when it lands), `rev`, `updated`, and the note-level fields `aiExcluded` and `origin` of ADR-0017 and ADR-0018 | 0012 |
| `meta` | `id` | id, title, folder, updated, size, a 200-character preview, `rev`. Written in the same transaction as the body, always. The list view reads only `meta`. | 0012 |
| `workspace` | one record | everything that is not a note: folders, settings (including the new-note default for `aiExcluded` and the AI budget), the workspace `revision` of ADR-0014 path 2, the schema version | 0012 |
| `quarantine` | auto id | original id, reason, the raw record exactly as found, source (load or import), time detected. Bounded by the user's action (restore, export or delete), not by a cleanup job. Nothing deletes it automatically. | 0012, 0014 |
| `migration` | one record | the migration state (see below) | 0012 |
| `queue` | auto `seq` | the pending-operation outbox. Indexes on `noteId` and `state`. Empty while its flag is off. | 0013 |
| `proposals` | `id` | AI proposals: payload, provenance, source references. Never note bodies. | 0018 |
| `ai_runs` | auto id | the local record of each AI call: provider, model, purpose, source note ids, excerpt hashes, truncation flags, latency, outcome. Never note bodies. | 0017 |

  The attachments store is not touched by this ADR.
- Write path: a note edit is one transaction that checks `rev`, puts the note, puts its meta and increments `rev`. A write carries the `rev` it loaded and is refused if the stored `rev` is newer. The refusal is shown to the user as in ADR-0014 path 2, and nothing is overwritten. This is the per-note revision that ADR-0014 deferred here, so two tabs editing different notes no longer collide. The workspace `revision` guards only the `workspace` record. Tabs tell each other about changes over a BroadcastChannel so a tab can refresh its list.
- The edit debounce (250 ms) stays. The adapter stays behind the persistence boundary, so the editor never sees IndexedDB.
- ADR-0014's persist gate, import and erase rules apply to this layout. Erase includes the new stores and the quarantine, with the read-back check.
- Export reads notes one record at a time and writes incrementally (ADR-0011 invariant 10). This layout is what makes that possible.

## Migration from the single-document workspace

This is the highest-risk part of the change. Facts about main at 19b3f4d, from the spike's reading of the code and not run: database `mindcraft` version 1 has one object store `docs` (keyPath `key`). The whole workspace is one row `{key: "workspace", value: {notes, folders}}`. `components/App.tsx` loads it with `readDoc`, passes it through `sanitizeNotes`, and rewrites the whole row 250 ms after a change and on `visibilitychange`. Attachments live in a separate database, `mindcraft-files`. The AI config is another `docs` row. `lib/migrate.ts` already moves localStorage to IndexedDB with write, read back, compare and then delete the old copy.

1. **Preconditions, all required.**
   - The persist gate of ADR-0014 path 1 is open, meaning the read of the old document succeeded.
   - A durable pre-migration copy exists, produced by the incremental export of ADR-0011 invariant 10. **This ADR depends on that export landing first** (the queued fix, D9). Today's `buildBackup` dies silently around 100 to 110 MB of attachments on a 2 GB machine and will die lower on a phone, so it can't produce the copy. Until the incremental export exists and is tested, this migration must not ship.
   - Free space is checked with `navigator.storage.estimate()`. The migration writes per-note records while keeping the snapshot, which roughly doubles storage. If the free quota is below twice the size of the old workspace, it does not run and the user is told why.
2. **Read raw records, never through `sanitizeNotes`.** `lib/notes.ts` keeps only the first 5000 notes (`raw.slice(0, 5000)`), cuts each body at 2,000,000 characters, and drops notes with an invalid id or an empty title, and every load goes through it. A workspace above 5000 notes already loses notes silently today, and a migration that read through the same path would copy that loss to disk permanently. The migration reads the stored row as it is. Every record it would drop, truncate or reject goes whole to `quarantine` first (ADR-0014 path 5). It counts the notes it read, the notes it wrote and the notes it quarantined, and it refuses to proceed unless read equals written plus quarantined.
3. **Upgrade mechanics.** `DB_VERSION` becomes 2. The versionchange transaction only creates every store in the table above and cannot wait for a long copy, so it copies nothing and leaves the old `docs` row untouched. The copy runs after the database is open, in normal transactions.
4. **Batches and a resumable marker.** The copy writes batches (for example 200 notes) where each batch puts the notes and their meta in one transaction and then updates the `migration` record (`state: copying`, count done, last id). Puts are by id, so the copy is idempotent. After a crash or a closed tab, the next load sees `state: copying` and resumes, or restarts from the beginning when the marker is unreadable. A half-migrated state is therefore an expected state with a defined recovery.
5. **A blocked upgrade has a stated answer, not a rejection.** The existing `onblocked` handler rejects with "Another tab is holding the database open", and today's code has no `onversionchange` handler, so an old tab never lets go. New code: the tab acquires a Web Locks lock so only one tab runs the migration, and tries the upgrade. If it is blocked, the tab opens the database without a version (which opens the current version 1) and runs read-only through the persist gate, so it cannot write over what the other tab is doing. It shows a notice: close the other MindCraft tabs and windows, then press Retry. Retry attempts the upgrade again. New code also registers `onversionchange` to close its own connection, so later upgrades are never blocked by it.
6. **Verify before switching.** Read back every note from the new stores and compare: the counts match the rule in 2, each note's content is byte-identical to the old one, and each meta field recomputes to the stored value. The attachments store is compared by id list and byte length. Any mismatch leaves `state: failed` with the list of failing notes.
7. **Switch.** Only after verification passes, set `migration.state = verified` and record the snapshot's note count and a digest in the marker. The app then reads the new stores. Until then it reads the old row and nothing the user sees changes.
8. **The old row stays.** It is not deleted in this release or in Phase 1, and the new code never writes it after the switch (read-only in all write paths). Deleting it is a later, explicit step with its own tests. `migrate.ts` (the `deleteDoc` calls at lines 150 to 151) and `eraseAll` (`clearDocs()` at App.tsx:282) must cover every store in the table, including `queue`, `proposals` and `ai_runs`, or erase leaves data behind (ADR-0014 path 3). Erase reads each store back to confirm it is empty.
9. **Two code versions at once.** Once the database is at version 2, an old tab or a cached old bundle asks for version 1, and IndexedDB refuses with a VersionError, so old code cannot write the old row over per-note data. This is standard IndexedDB behaviour, expected and not measured, and it needs a test. The same refusal means old code cannot read either. Its failed read must not be able to seed welcome notes, which is exactly ADR-0014 path 1 and why that fix must land first.
10. **If it fails halfway.** The app keeps reading the old row, which is intact, and shows a plain notice that the storage upgrade did not finish and the notes are safe. The next load resumes or restarts. If verification fails, the half-built copy may be discarded because it derives from an intact original, and that is the only deletion the migration does. The old row and the pre-migration copy are never discarded by it. At quota, a failed batch is expected to fail atomically with earlier data intact (the per-note variant did in the spike, this variant not run), so the old row stays the source of truth.
11. **Rollback, and the copy that makes it possible.** Until the first edit after the switch, rollback is releasing the previous version, which reads the intact old row. After that first edit the new stores hold data the old row does not, and rolling back goes through the pre-migration copy plus an export of the current notes. This narrows ADR-0011 invariant 3, which says a migration can be rolled back by releasing the previous version. Dual-writing the old row would put back the cost this ADR removes (611 ms per edit at 10k notes), so it is not done. ADR-0011 invariant 3 gets this amendment: "until the first write after the switch, and through export after that".
    The pre-migration copy is kept, **not deleted when verification passes**, because after the first edit it is the only way back. It lives in a separate IndexedDB database, `mindcraft-backup`, as chunked records written as the incremental export streams (invariant 10). It is separate so the `mindcraft` upgrade cannot touch it. It survives a reload. It is bounded by the user's action: Settings shows "Backup made before storage upgrade: date, size", with Download and Delete. After the switch the user sees a one-time notice that says the copy exists, where it is, and that it can be downloaded. Erase-all asks about it as its own question and does not remove it silently. It sits in the same origin as everything else, so a Safari eviction takes it too (ADR-0011). It protects against bugs in the migration, not against eviction. The download offered by ADR-0008 step 2a is what protects against eviction.

## Consequences

- Edits no longer scale with workspace size, and the list and first note render without loading the whole workspace.
- Two tabs can edit different notes without a collision, and the same note is refused rather than overwritten.
- Tests that must exist before this ships: migration on fixtures of every earlier stored shape (byte-identical content, counts, quarantine); a workspace of more than 5000 notes (no loss, read equals written plus quarantined); an interrupted migration that resumes; a blocked upgrade and its read-only fallback; a verification mismatch; old code getting a VersionError on a version 2 database; the quota behaviour of this layout; two tabs writing; a version 1 to 2 upgrade on a 10k-note database; a run on a real phone and on iOS Safari; a run above 10k notes. The incremental export (D9) lands first.
- The `rev` and `workspace.revision` fields are additive data changes under ADR-0011 invariant 3: backup first, and a fixture for every earlier version.
- The server copy is not optional for users who want their notes to outlive a browser decision (ADR-0011, the Safari eviction limit). This ADR improves local performance. It does not make local storage durable.
- sqlite-wasm can be reconsidered with evidence, namely a measurement of a worker design that survives two tabs, and this ADR should then be superseded rather than edited.

## What this does not decide

- The sync protocol and how `rev` maps to server revisions (later ADR, after the gate in ADR-0009).
- The pending-operation queue's storage (ADR-0013). It may use a separate store in the same database.
- Search indexing and the graph, which read `meta` and `notes` through the adapter.
- When the old document is deleted.
- Attachment storage, which stays as it is.
