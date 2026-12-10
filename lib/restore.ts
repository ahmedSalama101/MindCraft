/** Putting a spaces backup back on a device.
 *
 *  `lib/backup.ts` reads the file; this module writes what it read. The two are apart because a file can
 *  be read without touching the device (that is what makes a refusal cheap), and because the write has
 *  an order that matters:
 *
 *  1. attachment bytes first, so a note never points at a file that is not here yet;
 *  2. then every space record and the index in one transaction, so a restore cannot land half of itself;
 *  3. then the version logs, per note, so one damaged log costs one log and not the restore.
 *
 *  A file that references a file which could not be restored is refused before any note is written. That
 *  is the whole point of the order: a notebook that looks complete and silently lost its attachments is
 *  worse than a restore that says it could not run.
 *
 *  What a restore does not do: it does not switch the device to the space the file says was open. That
 *  pointer describes the device the file came from, and moving someone out of what they are working in is
 *  not a restore (ADR-0024).
 */
import { type Note, adoptIncoming, sanitizeFolders } from "./notes";
import { base64ToBlob, remapAttachmentRefs, removeFile, restoreFile } from "./attachments";
import { type IncomingSpace, type ParsedSpacesBackup, revisionsForImport } from "./backup";
import { importRevisions } from "./revisions";
import {
  DEFAULT_SETTINGS,
  SETTINGS_KEY,
  SETTINGS_SCHEMA_VERSION,
  type Settings,
  type SettingsProblem,
  readSettings,
} from "./settings";
import { loadStoredNotes } from "./startup";
import {
  DOCS,
  SETTINGS_STORE,
  SPACES_KEY,
  StoreNotReadable,
  describeStorageError,
  putRecords,
  readDoc,
  storeIsUnreadable,
  updateDoc,
  workspaceKey,
} from "./store";
import {
  SPACES_SCHEMA_VERSION,
  type SpacesIndex,
  currentSpaceOf,
  ensureSpaces,
  liveSpaces,
  mirrorCurrentSpace,
  readSpaces,
  validateSpaces,
} from "./spaces";

export type RestoredSpaceReport = {
  id: string;
  name: string;
  /** True when the file named a space this device did not have, so the restore made it. */
  created: boolean;
  /** Notes added, notes brought back from the trash, copies kept because the id was taken, and notes the
   *  file listed that were already here. */
  added: number;
  restored: number;
  keptBoth: number;
  already: number;
  /** Notes in the file that could not be read at all. */
  skipped: number;
  /** True when the space ends up in the deleted list, so the surface can say where its notes went
   *  instead of leaving a person to find them. */
  deleted: boolean;
};

export type RestoreReport = {
  spaces: RestoredSpaceReport[];
  files: {
    restored: number;
    keptSeparately: number;
    failed: { id: string; name: string }[];
    /** Attachment ids the file's notes point at that the file carried no bytes for. Those notes came in
     *  exactly as the device that wrote the file had them; the count is so the person can see it. */
    missing: number;
  };
  revisions: { written: number; failed: number };
  /** True when the file carried preferences and they were written (a file from before version 4 carries
   *  none, and the defaults are written, which is what the single-notebook import has always done). */
  settingsApplied: boolean;
  settingsProblems: SettingsProblem[];
  /** Spaces in the file that could not be read. The restore ran; this says what it could not take. */
  spaceProblems: string[];
  /** The space the device is in after the restore. Never taken from the file. */
  currentSpaceId: string;
};

export type RestoreOutcome =
  | { status: "restored"; report: RestoreReport }
  | { status: "refused"; reason: string }
  | { status: "failed"; error: string };

export type RestoreOptions = {
  /** The clock the adoption uses, so a test can pin it. */
  now?: number;
  /** Where a version 1 to 4 file lands. Defaults to the space that is open. A version 5 file ignores it:
   *  each space it carries goes to its own id. */
  targetSpaceId?: string;
};

const ATTACH_REF = /attach:([A-Za-z0-9_-]+)/g;

/** Every attachment id any note in the file points at, across every space. */
function referencedFiles(spaces: IncomingSpace[]): Set<string> {
  const referenced = new Set<string>();
  for (const space of spaces) {
    for (const note of space.notes) {
      for (const match of note.content.matchAll(ATTACH_REF)) referenced.add(match[1]);
    }
  }
  return referenced;
}

const sameRecord = (a: { notes: Note[]; folders: string[] }, b: { notes: Note[]; folders: string[] }) =>
  JSON.stringify(a) === JSON.stringify(b);

/** Writes a file this build read back onto the device. Returns what it actually committed, never what it
 *  meant to: the report is built from the adoption results, and a space whose write did not land is not in
 *  it. */
export async function restoreSpacesBackup(
  parsed: ParsedSpacesBackup,
  options: RestoreOptions = {},
): Promise<RestoreOutcome> {
  const now = options.now ?? Date.now();
  if (storeIsUnreadable()) return { status: "refused", reason: new StoreNotReadable().message };
  if (parsed.spaces.length === 0) return { status: "refused", reason: "That backup holds no space to restore." };

  let index: SpacesIndex;
  try {
    // A restore is allowed to be the first thing that ever happens on a device: the default space is made
    // here exactly as a start makes it, so the file has somewhere to land.
    const ensured = await ensureSpaces(now);
    if (ensured.status === "failed") return { status: "failed", error: ensured.error };
    const record = await readSpaces();
    if (record.status !== "ok") {
      return {
        status: "failed",
        error: "The list of spaces on this device could not be read, so nothing was imported. Your file has not been changed.",
      };
    }
    index = record.index;
  } catch (err) {
    return { status: "failed", error: describeStorageError(err) };
  }

  const currentSpaceId = await currentSpaceOf(index);
  const targetId = options.targetSpaceId ?? currentSpaceId;
  if (!liveSpaces(index.spaces).some((space) => space.id === targetId)) {
    return { status: "refused", reason: "That space is not on this device any more, so nothing was imported." };
  }

  // 1. Attachment bytes. A file whose id is taken keeps both copies, and the notes that came with it are
  // pointed at the copy that arrived with them rather than at the one already here.
  //
  // Every byte this restore adds is remembered, because a restore that stops after this step must leave the
  // device as it found it. The bytes are written first (a note must never point at a file that is not here
  // yet), so the only way to keep that promise on a refusal is to take them out again. Only ids this
  // restore created are ever removed: a file that was already on the device is never touched.
  const renames = new Map<string, string>();
  const failedFiles: { id: string; name: string }[] = [];
  const createdFiles: string[] = [];
  let restoredFiles = 0;
  let keptSeparately = 0;
  for (const rec of parsed.files) {
    try {
      const done = await restoreFile({ id: rec.id, name: rec.name, type: rec.type, blob: base64ToBlob(rec.data, rec.type) });
      if (done.keptSeparately) {
        keptSeparately += 1;
        createdFiles.push(done.id);
        renames.set(rec.id, done.id);
      } else {
        restoredFiles += 1;
        createdFiles.push(done.id);
      }
    } catch {
      failedFiles.push({ id: rec.id, name: rec.name });
    }
  }

  /** Undoes the attachment bytes this restore wrote, best effort. A byte that will not come out is
   *  unreferenced and harmless; a refusal that left the notebook untouched is the promise that matters. */
  const discardFiles = async () => {
    for (const id of createdFiles) {
      try {
        await removeFile(id);
      } catch {
        /* unreferenced bytes are not a reason to report a second failure */
      }
    }
  };

  // A note may only be written if every file it references made it. Anything else writes notes whose
  // attachments are missing, which is the one thing a restore must never do quietly.
  const referenced = referencedFiles(parsed.spaces);
  const blocking = failedFiles.filter((file) => referenced.has(file.id));
  if (blocking.length > 0) {
    await discardFiles();
    const named = blocking.slice(0, 3).map((file) => `"${file.name}"`).join(", ");
    const more = blocking.length > 3 ? " and more" : "";
    return {
      status: "refused",
      reason: `Nothing was imported: ${blocking.length === 1 ? "a file this backup needs could not be read" : `${blocking.length} files this backup needs could not be read`} (${named}${more}). The notes that use ${blocking.length === 1 ? "it" : "them"} were not written either, so no note was brought in pointing at a file that is not here.`,
    };
  }

  // 2. Each space's record, and the index entry for a space the file brought that the device did not have.
  const planned = parsed.spaces.map((incoming) => {
    const id = incoming.id || targetId;
    return { incoming, id, known: index.spaces.find((space) => space.id === id) };
  });
  const made = planned
    .filter((entry) => !entry.known)
    .map((entry) => ({
      id: entry.id,
      name: entry.incoming.name,
      created: entry.incoming.created || now,
      ...(entry.incoming.deletedAt !== undefined ? { deletedAt: entry.incoming.deletedAt } : {}),
    }));

  let committedIndex = index;
  if (made.length > 0) {
    try {
      committedIndex = await updateDoc<SpacesIndex>(SPACES_KEY, (current) => {
        const { index: stored, problems } = validateSpaces(current);
        if (!stored) throw new Error(`The list of spaces on this device could not be read (${problems.join("; ")}), so nothing was imported.`);
        const have = new Set(stored.spaces.map((space) => space.id));
        const add = made.filter((space) => !have.has(space.id));
        return add.length === 0 ? stored : { ...stored, spaces: [...stored.spaces, ...add] };
      });
    } catch (err) {
      await discardFiles();
      return { status: "failed", error: describeStorageError(err) };
    }
  }

  /** Takes back the space entries this restore listed, for a write that failed after them. The records are
   *  written in one transaction that either lands whole or not at all; the list of spaces is its own record,
   *  so a restore that fails between the two would otherwise leave an empty space on the device, which is a
   *  change nobody asked for. Best effort: a space left listed but empty holds no notes and no note is lost. */
  const discardSpaces = async () => {
    if (made.length === 0) return;
    const ids = new Set(made.map((space) => space.id));
    try {
      await updateDoc<SpacesIndex>(SPACES_KEY, (current) => {
        const { index: stored } = validateSpaces(current);
        if (!stored) return { spaces: [], schemaVersion: SPACES_SCHEMA_VERSION };
        return { ...stored, spaces: stored.spaces.filter((space) => !ids.has(space.id)) };
      });
    } catch {
      /* the notes were never written, so an empty space is the whole of what is left */
    }
  };

  const writes = new Map<string, { store: string; key: string; value: unknown; bumpRev?: boolean }>();
  const reports: RestoredSpaceReport[] = [];
  const addedIds = new Map<string, string[]>();

  for (const entry of planned) {
    let existing: { notes: Note[]; folders: string[] };
    try {
      const record = await readDoc<{ notes?: unknown; folders?: unknown }>(workspaceKey(entry.id));
      existing = record
        ? { notes: loadStoredNotes(record.notes).notes, folders: sanitizeFolders(record.folders) }
        : { notes: [], folders: [] };
    } catch (err) {
      await discardFiles();
      await discardSpaces();
      return { status: "failed", error: describeStorageError(err) };
    }
    const incoming = remapAttachmentRefs(entry.incoming.notes, renames);
    const adoption = adoptIncoming(existing.notes, incoming, now);
    const back = new Map(adoption.restored.map((note) => [note.id, note] as const));
    const next = {
      notes: [...adoption.added, ...existing.notes.map((note) => back.get(note.id) ?? note)],
      folders: Array.from(new Set([...existing.folders, ...entry.incoming.folders])),
    };
    // The same space listed twice in one file would otherwise be written twice, and the second write would
    // start from the record read before the first. The adoption above already folded both into one record
    // only when the ids matched; a repeated id is rejected at parse time, so this is a guard, not a case.
    writes.set(`${DOCS}:${workspaceKey(entry.id)}`, { store: DOCS, key: workspaceKey(entry.id), value: next, bumpRev: true });
    addedIds.set(entry.id, adoption.added.map((note) => note.id));
    reports.push({
      id: entry.id,
      name: entry.known?.name ?? entry.incoming.name,
      created: !entry.known,
      added: adoption.added.length,
      restored: adoption.restored.length,
      keptBoth: adoption.keptBoth.length,
      already: adoption.alreadyImported,
      skipped: entry.incoming.noteSkips.length,
      deleted: committedIndex.spaces.find((space) => space.id === entry.id)?.deletedAt !== undefined,
    });
    if (sameRecord(existing, next) && entry.known) {
      // Nothing changed in this space: the write is dropped so a restore of a file that is already here
      // does not touch a record at all. `putRecords` would still write the same bytes, but a write is a
      // commit, and a commit is what a failed restore is measured by.
      writes.delete(`${DOCS}:${workspaceKey(entry.id)}`);
    }
  }

  // 3. The preferences, in the same transaction as the notes. The pointer is the device's, not the file's.
  let settings = DEFAULT_SETTINGS;
  try {
    const prefs = await readSettings();
    settings = {
      ...parsed.settings,
      rev: prefs.settings.rev + 1,
      schemaVersion: SETTINGS_SCHEMA_VERSION,
      currentSpaceId,
    };
  } catch {
    // A preferences record that cannot be read is not a reason to refuse a notebook: the defaults are
    // written and the notes still land.
    settings = { ...DEFAULT_SETTINGS, currentSpaceId };
  }
  writes.set(`${SETTINGS_STORE}:${SETTINGS_KEY}`, { store: SETTINGS_STORE, key: SETTINGS_KEY, value: settings });

  if (writes.size > 0) {
    try {
      await putRecords([...writes.values()]);
    } catch (err) {
      // Nothing landed: the transaction either committed whole or not at all, so the bytes and the space
      // entries this restore added go back, and the device is as it was.
      await discardFiles();
      await discardSpaces();
      return { status: "failed", error: describeStorageError(err) };
    }
  }

  // 4. The version logs, per note, so one damaged log costs one log.
  let revisionsWritten = 0;
  let revisionsFailed = 0;
  for (const ids of addedIds.values()) {
    const own = revisionsForImport(parsed.revisions, ids);
    for (const [noteId, log] of Object.entries(own)) {
      try {
        revisionsWritten += await importRevisions({ [noteId]: log });
      } catch {
        revisionsFailed += 1;
      }
    }
  }

  // The restore wrote space records directly, so the mirror an older build reads may be holding the
  // notebook as it was before the file. Best effort: the restore has already committed and must not fail
  // over a downgrade courtesy.
  await mirrorCurrentSpace();

  return {
    status: "restored",
    report: {
      spaces: reports,
      files: { restored: restoredFiles, keptSeparately, failed: failedFiles, missing: parsed.missingRefs.length },
      revisions: { written: revisionsWritten, failed: revisionsFailed },
      settingsApplied: true,
      settingsProblems: parsed.settingsProblems,
      spaceProblems: parsed.spaceProblems,
      currentSpaceId: committedIndex.spaces.some((space) => space.id === currentSpaceId) ? currentSpaceId : (liveSpaces(committedIndex.spaces)[0]?.id ?? ""),
    },
  };
}
