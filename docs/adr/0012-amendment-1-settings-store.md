# ADR-0012 amendment 1: the settings store, the pre-paint mirror, and backup version 4

- Status: accepted by the supervisor as the owner's delegate, pending the owner's review. The owner approved the customization plan and the backup format change on 2026-12-05.
- Date: 2026-12-05
- Amends: `docs/adr/0012-local-persistence.md`, the stores table in the Decision and the migration rules.
- Relates to: ADR-0011 (invariants 3, 4, 9, 10), ADR-0014 (paths 1, 3 and 6), ADR-0017 and ADR-0018 (the fields they had placed in `workspace`).

## Why this amendment, and why it is not a version 3

ADR-0012 says every store that can be named today is created in the one upgrade to schema version 2, and that a new store needs an amendment which must say why it could not have been listed then.

It could have been listed then, and that is the point: the customization work needs a home for user preferences, and this amendment is written **before the version 2 layout ships**, so the store is created in the same upgrade and no device ever walks into a version 3. If the layout ships without it, adding it later forces exactly the blocked-upgrade problem that migration rule 5 exists to survive.

## Context

Today there is no settings model. The theme is a `localStorage` string applied before first paint by a hashed inline boot script (`lib/theme.ts`), the AI configuration is a document in the old single `docs` store, and the customization plan calls for accent colour, font sizes, line width, hotkey bindings, editor defaults and feature toggles, all of which have to persist, survive a backup restore, and be erased by "erase all data on this device".

Two facts shape the decision:

- Preferences must apply **before the first paint**, and IndexedDB is asynchronous. A colour that arrives one frame late is a flash, and a theme that arrives one frame late is the bug the current boot script exists to prevent.
- Preferences must never be able to damage notes. Today the workspace record holds folders and settings together, so a corrupt preference and the notes share a fate.

## Options considered

1. **Keep preferences in the `workspace` record.** Rejected. Every preference write would bump the workspace revision, so changing the accent would collide with a note edit in another tab, and a bad preference would sit in the same record as the folders.
2. **Preferences in `localStorage` only.** Rejected. It is the 5 MB synchronous store the app moved away from, it is not in the backup, and a preference that exists only in a mirror is a preference the user loses on restore.
3. **A `settings` store in IndexedDB, with a small `localStorage` mirror for the paint-critical values.** Chosen.
4. **Both, i.e. two homes.** Rejected. Two homes is how two rules drift, which is the lesson of ADR-0010.

## Decision

### The store

| Store | Key | Holds | Owner ADR |
| --- | --- | --- | --- |
| `settings` | one record, `prefs` | the device-level preference document: theme mode (`dark`, `light`, `system`), the accent hue and its derived tokens, interface and editor font sizes, monospace stack choice, readable line width, the hotkey binding overrides, editor defaults (default mode, spellcheck, toolbar visibility, find defaults, panel defaults), feature toggles, and a `schemaVersion`. Not a note, not a workspace fact. | 0012 amendment 1 |

Rules for the record:

- **Validated on read, defaults filled.** Every field is type-checked, an unknown key is dropped, and an out-of-range value falls back to its default. A settings record that fails validation is reported in Settings with a "reset preferences" action, and the app runs on defaults. It never blocks the app from opening.
- **One writer.** Preferences are written through a single `settings.write` path that does a compare-and-set on a `rev` field the record carries, the same shape as the note write, so two tabs changing different preferences do not overwrite each other's whole document. A conflict is refused and shown, never merged silently.
- **Preferences are not note commands.** They do not go through the ADR-0014 dispatcher, which is for note and document state, and they do not append to undo history. They are their own small operation with their own precheck, and this paragraph is the record that the dispatcher boundary was considered and not widened.

### The `workspace` record narrows

ADR-0012's table says the `workspace` record holds "folders, settings (including the new-note default for `aiExcluded` and the AI budget), the workspace `revision`, the schema version". This amendment moves the two settings named there into the `settings` store, and narrows the `workspace` row to folders, the workspace `revision` and the schema version.

This does not break ADR-0011 invariant 3 (never drop or rewrite an old field in the same release that adds the new one), because neither field has shipped: ADR-0017 and ADR-0018 are proposed, and no stored record contains them. The reason to move them rather than keep two homes is ADR-0010's: a rule with two definitions drifts.

### The pre-paint mirror

- `localStorage["mindcraft:prefs"]` holds a JSON object with **only** the values that must be right in the first frame: theme mode, the resolved theme for `system`, the accent tokens, interface font size, editor font size, line width. Nothing else. Hotkeys, toggles and editor defaults are not paint-critical and do not belong in a synchronous store.
- The boot script reads it, sets the `light` class, and writes the CSS variables on `documentElement.style`. That is a CSSOM write, which `style-src-attr 'unsafe-inline'` and `style-src 'self'` do not block; the script stays inline and hashed, so the policy does not change. Everything is inside `try/catch`, so a corrupt mirror cannot stop the app from painting.
- **IndexedDB is the source of truth.** On load the settings record is read and the mirror is rewritten from it. If the record is missing or invalid, the mirror's values are used for this session and written into the record, so a single bad read cannot lose a preference. The mirror is never the only home of any value.
- **A failed write is reported, not hidden.** If the settings write fails at quota, the save banner says so; the mirror keeps the current session looking right and the next successful write repairs it. This is ADR-0011 invariant 5 applied to a preference rather than to a note.

### Backup version 4

- `BACKUP_VERSION` becomes 4. A version 4 file is `{version: 4, exported, notes, folders, files, revisions, settings}`.
- Export always writes `settings`. Import validates it field by field, fills defaults for anything missing, and reports in the summary what it changed. **A bad preference never fails an import**: a preference is not a reason to refuse the notes, so an unreadable settings object is reported and defaults apply. That is the opposite of the rule for notes, and the asymmetry is deliberate.
- A version 1, 2 or 3 file still restores, with defaults for settings. Every version keeps a fixture and a full-restore test (ADR-0011 invariant 4).
- An older build reading a version 4 file refuses it, because `parseBackup` accepts `1 | 2 | 3`. Refusing is the safe direction: old code cannot silently restore a notebook and drop its preferences without saying so.
- Import goes through ADR-0014 path 6 unchanged, including the pre-import copy. The settings write joins that commit, so a half-applied import cannot leave preferences from a file the user then discarded.

### Migration, added to ADR-0012's rule list

- **Rule 3b.** If preferences exist before the version 2 layout lands, they live in the old `docs` store under key `settings`. The migration reads that record raw, validates it, and writes it into the `settings` store inside the same batch flow as the workspace. A record that fails validation is written whole to `quarantine` (ADR-0014 path 5) and defaults apply; it is never silently dropped. The store is created empty in the versionchange transaction, so a device with no preferences simply starts on defaults.
- **Rule 8 is extended.** The list of stores that `eraseAll` must cover and read back now includes `settings`, and the `mindcraft:` prefix sweep already clears the mirror.

## Consequences

- A preference cannot take the notes with it, and a corrupt preference cannot stop the app from opening.
- Changing the accent does not touch the workspace revision, so it cannot collide with a note edit in another tab.
- Backup version 4 is a persistent-format change, so it carries a fixture for versions 1, 2, 3 and 4, and a restore test for each. It was approved with the plan.
- Tests that must exist before this ships: a settings record of every bad shape (missing field, wrong type, out-of-range, unknown key) opens the app on defaults and reports it; a mirror that is corrupt or absent still paints; the mirror and the record diverging resolves in favour of the record; a version 1, 2 and 3 backup restores with defaults; a version 4 backup round-trips every field; erase-all leaves the settings store empty and the mirror gone; two tabs changing different preferences both land.
- The settings store is one more store in the version 2 upgrade, which is why this amendment exists before that upgrade ships.

## What this does not decide

- The settings screen's layout, and which controls exist. That is the customization plan, and the controls are UI.
- Whether preferences sync between devices. They do not, until ADR-0009's sync gate opens; a preference is device-level today and the backup is how it travels.
- The schema of each individual preference beyond the fields named here. Each feature that adds a preference adds a validated field, and the validation rule above is what it has to satisfy.
- Whether CSS snippets are ever allowed. If they are, they are a preference like any other and they live in this record; whether they are allowed at all is a separate decision with a CSP spike behind it.
- Quarantine retention, which stays as ADR-0012 and ADR-0014 path 5 wrote it: bounded by the user's action, never by a cleanup job.
