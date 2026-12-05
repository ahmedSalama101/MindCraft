# Browser end-to-end suite

This suite drives the **built** app (`out/`, the static export) the way a person does: it clicks the
real buttons, types in the real editor, answers the real confirmation dialogs, downloads the real
backup file and reloads the real page. Nothing is mocked and no app module is imported directly.

It exists because the most dangerous MindCraft defects are data-safety defects that only appear in a
browser: a note that looks saved and is not, a restore that duplicates, an import that writes where it
should not, data that does not survive a reload. Unit tests cannot see those. This can.

## What it proves

| File | Flow |
| --- | --- |
| `notes.spec.ts` | The app boots with no uncaught error. A created note reaches IndexedDB and survives a reload. An edited title and body are saved and survive a reload. Delete removes the note from the tree **and** the device, and it stays gone after a reload. |
| `backup.spec.ts` | Export writes one `mindcraft-backup-YYYY-MM-DD.json` holding the note and its text. A backup restores into a clean second browser context, a second import of the same file adds no duplicate, and the note survives a reload. An attached file travels through export and import with its bytes intact, under the same id the note references, and survives a reload. The import report's note count matches the notes that actually landed in IndexedDB. |
| `trash.spec.ts` | Delete moves the note to the trash (still on the device, stamped), restore brings it back with its text intact, and emptying the trash purges only when **both** confirmations are answered yes: answering the first yes and the second no leaves the note on the device. The purged note is gone after a reload. |

## The device is the source of truth

Every assertion about saved data reads IndexedDB (`mindcraft` → `docs` → `workspace`) through
`readWorkspace()`, not the "Saved" label. The label is the app's own claim; the database is the fact.
A note can be on screen and absent from the database, and that is the defect class this suite targets.
Attachment bytes are read the same way, from their own database (`mindcraft-files` → `files`).

The import report is checked against the device, not against itself: the number the app says it
imported must equal the number of notes that appeared in IndexedDB, every added note must be one the
file described, and the records the file could not carry must be neither present nor counted.

## Trash gating (until PR #23 lands)

`main` has no trash: its delete is permanent. The trash screen arrives with PR #23. So each spec
branches on the UI it finds, not on a branch name:

- On a build without a trash, `trash.spec.ts` skips and says why, and `notes.spec.ts` runs the
  permanent-delete test.
- On a build with a trash, the reverse: `trash.spec.ts` runs the full delete/restore/purge flow and the
  permanent-delete test skips.

The skips disappear on their own once the trash is merged; nothing has to be edited. Until then, the
trash flow is verified by running this suite against PR #23's build:

```bash
git worktree add /tmp/pr23 origin/pr-23
cd /tmp/pr23 && npm ci && npm run build
cd - && E2E_APP_DIR=/tmp/pr23/out E2E_PORT=4183 npm run test:e2e
```

## Known defect markers

One test is marked `test.fail`: *"a restored backup leaves no two notes with the same title"*. On both
`main` and PR #23 a backup restored onto a fresh install carries the sender's three seeded welcome
notes with their own ids, so "Welcome to MindCraft", "Ideas" and "Reading list" exist twice and
`[[wiki links]]` resolve to whichever comes first. The fix direction is deterministic ids for the
seeded notes.

`test.fail` keeps CI green while the defect is known, and turns **red** the moment the behaviour is
fixed ("Expected to fail, but passed"). When that happens, delete the marker: the test is then a normal
assertion. The marker was checked by building the proposed fix (deterministic seed ids) and confirming
the run fails that way.

## Run it

```bash
npm run build        # produces ./out, the artifact under test
npx playwright install chromium   # once per machine (CI uses --with-deps)
npm run test:e2e
```

The suite starts its own static server (`e2e/serve.mjs`) on `127.0.0.1:4173`, so nothing else needs to
be running. Point it at another build or an already-running server with `E2E_APP_DIR` or
`E2E_BASE_URL`.

Artifacts on failure: a screenshot, a video and a trace per failing test, plus an HTML report in
`playwright-report/`. In CI (`.github/workflows/e2e.yml`) those are uploaded, and the job fails on any
failed test.

## What it does not cover yet

- No cross-device sync (the app has none).
- No visual assertions; this suite proves behaviour and device state, not layout.
- One attachment at a time, small files. Very large attachments (tens of MB) are not exercised.
