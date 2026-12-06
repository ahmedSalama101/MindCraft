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
| `tabs.spec.ts` | Two tabs on one workspace: a note written in one tab must not disappear when another tab saves, and both tabs must agree with the device after a reload. **Red until the two-tab fix lands**, see below. |
| `persistence-failure.spec.ts` | A write that fails is shown as a banner and never as "Saved", and Retry writes the text on screen once storage recovers. An edit made just before the page is hidden reaches the device before the 250ms debounce, which is the only protection for the end of a phone session. |
| `mermaid.spec.ts` | A ```mermaid fence draws a diagram rather than a code block, the diagram is legible on both themes (contrast measured from the painted colours), a note with no diagram fetches nothing new while a note with one fetches the library, and a source mermaid cannot read falls back to the code block with a reason and leaves the note readable. |
| `mobile.spec.ts` | Phone layout (Pixel 5 project): attaching a file from the editor menu, the bytes on the device, a reload, and a working link in Read mode. |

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

## Two known defects, both marked `test.fail`

Both are data loss: the person sees nothing wrong, and the note is gone after a reload. Each test asserts
the outcome rather than the mechanism, so any correct fix turns the run red ("Expected to fail, but
passed") and the marker comes off without touching the assertions.

**A save from one tab overwrites a note another tab wrote** (`tabs.spec.ts`). Two tabs share one
IndexedDB, and the app saves the whole workspace as one snapshot from the memory of the tab that saves,
so a tab that has been open for a while writes a snapshot that predates the other tab's note and erases
it. Measured on `main` at 19b3f4d and on PR #23 at 8c55482: the note written in tab A is absent from
IndexedDB after tab B saves, and both tabs show the same list after a reload. The marker was checked by
building a fix that re-reads the device and merges before writing, and confirming the run fails with
"Expected to fail, but passed". The commit that lands the two-tab fix must delete the `test.fail()` call
in the same commit.

**A restored backup leaves two notes with the same title** (`backup.spec.ts`). On both `main` and PR #23
a backup restored onto a fresh install carries the sender's three seeded welcome notes with their own
ids, so "Welcome to MindCraft", "Ideas" and "Reading list" exist twice and `[[wiki links]]` resolve to
whichever comes first. The fix direction is deterministic ids for the seeded notes; the marker was
checked by building that fix and confirming the run fails the same way.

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

## The visual harness

`npm run visual:check` (after `npm run build`) compares 32 screenshots (eight screens, dark and light, 390x844 phone at 2x and 1280x800 desktop) against `e2e/visual-baseline/`, tolerating at most 2 differing pixels per picture (see below). `npm run visual -- --update-snapshots` rewrites them. It has its own config, `playwright.visual.config.ts`, and is not part of `npm run test:e2e`, because baselines depend on the machine that drew them. `node scripts/metrics.mjs --check` compares CSS and JS sizes with `metrics.baseline.json`. The graph is not in the pixel set on purpose: it is a live simulation. See ADR-0020.

### A local run is triage, not a verdict

The committed baselines are ubuntu-24.04 rasterisation: the workflow drew them on a GitHub-hosted `ubuntu-24.04` runner (workflow run 47592296807, baseline commit ae90c80, Actions runner 2.338.2; the job's Set up job log names the exact image build), and they are the only ones that count. Text anti-aliasing differs between operating systems, so on macOS or Windows an unchanged app still shows small diffs on every text-heavy screen. Read the diff images to see what actually changed, and when you need a picture of your own change, rewrite the baselines locally with `npm run visual -- --update-snapshots` and look at them.

The 2-pixel tolerance is measured, not guessed: two runner instances drawing the same commit once disagreed by exactly 2 pixels on `editor-read--light--desktop`, which is rasterisation noise. A token colour change moves thousands of pixels, so the harness still fails on the smallest change worth seeing.

The size baseline has the same lesson in a smaller place: two runner runs of identical code once reported the same raw JS and 1 byte more gzip (252157 -> 252158), so `metrics.mjs` compares JS with a 1024 B tolerance instead of demanding an exact match. Never commit a baseline a laptop drew: push the branch to `ci/visual-baseline`, let the workflow rewrite and commit them on the runner, and take that commit.
