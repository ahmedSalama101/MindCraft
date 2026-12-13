/** One-time move of the notes from localStorage to IndexedDB.

 * The order matters: read the old copy, write it, read it back and compare, and only then delete
 * the old copy. If any step fails the old keys stay where they are, so the next load can try again
 * and nothing is lost in between. A migration that cannot be verified is reported, never assumed.
 */
import { NOTE_LIMIT, type Note, type NoteRepairs, type NoteSkip, sanitizeFolders, sanitizeNotesWithReport } from "./notes";
import { AI_KEY, DOCS, Workspace, WORKSPACE_KEY, deleteDoc, describeStorageError, readDoc, readRecord, deleteRecord, writeDoc } from "./store";
import { type Settings, type SettingsProblem, SETTINGS_KEY, readSettings, validateSettings, writeSettings } from "./settings";

/** Current and pre-rename keys. The first non-empty one wins. */
export const NOTES_KEYS = ["mindcraft:v1", "mdcraft:v1"];
export const AI_LOCAL_KEYS = ["mindcraft:ai:v1", "mdcraft:ai:v1"];

export type StorageLike = { getItem(key: string): string | null; removeItem(key: string): void };

export type MigrationOutcome =
  | { status: "nothing-to-migrate" }
  | {
      status: "migrated";
      notes: Note[];
      folders: string[];
      /** What the move could not take out of the old copy, in words the app can show. Present only when
       *  something was left behind, which also means the old copy is still there. */
      keptSource?: string;
    }
  | { status: "already-migrated"; notes: Note[] | null; folders: string[] }
  | { status: "failed"; error: string; notes: Note[] | null; folders: string[] };

const browserStorage = (): StorageLike => {
  try {
    return window.localStorage;
  } catch {
    return { getItem: () => null, removeItem: () => undefined };
  }
};

export function firstPresent(keys: string[], storage: StorageLike): { key: string | null; raw: string | null } {
  for (const key of keys) {
    try {
      const raw = storage.getItem(key);
      if (raw) return { key, raw };
    } catch {
      /* storage blocked: nothing to migrate */
    }
  }
  return { key: null, raw: null };
}

/** What the old localStorage copy holds, and what could not be read out of it.
 *
 *  The records that could not be read matter as much as the ones that could: the migration is the one path
 *  that deletes its own source, so a record it cannot read is a note nobody will see again unless the source
 *  is kept. `parseLegacyWorkspace` is this, for a caller that only wants the notes. */
export type LegacyWorkspace =
  | { status: "absent" }
  | { status: "unreadable"; error: string }
  | {
      status: "read";
      notes: Note[];
      folders: string[];
      /** How many records the blob listed, and how many of them could not be read. */
      total: number;
      skipped: NoteSkip[];
      repairs: NoteRepairs;
    };

export function readLegacyWorkspace(raw: string | null): LegacyWorkspace {
  if (!raw) return { status: "absent" };
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return { status: "unreadable", error: "The notes saved in this browser are not readable, so they were left exactly as they are." };
  }
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
    return { status: "unreadable", error: "The notes saved in this browser are not readable, so they were left exactly as they are." };
  }
  const data = parsed as { notes?: unknown; folders?: unknown };
  if (!Array.isArray(data.notes)) {
    return { status: "unreadable", error: "The notes saved in this browser have no list of notes in them, so they were left exactly as they are." };
  }
  // The legacy blob goes through the same repairing parse the load uses. It used to call the dropping
  // parser, so a blank title, an unusable id or a repeated id was thrown away before the repairing load
  // could ever see it, and this is the one-time upgrade of every existing install.
  const report = sanitizeNotesWithReport(data.notes, { repairBrokenRecords: true });
  return {
    status: "read",
    notes: report.notes,
    folders: sanitizeFolders(data.folders),
    total: report.total,
    skipped: report.skips,
    repairs: report.repairs,
  };
}

/** Turns the old JSON blob into notes and folders, or null when it is not readable. A blob that is only
 *  partly readable still comes back with the notes that read: the caller decides what to do about the rest,
 *  and `readLegacyWorkspace` is what tells it there is a rest. */
export function parseLegacyWorkspace(raw: string | null): { notes: Note[]; folders: string[] } | null {
  const read = readLegacyWorkspace(raw);
  return read.status === "read" ? { notes: read.notes, folders: read.folders } : null;
}

/** Deep equality on the fields the app stores, used to prove the write landed. */
export function sameWorkspace(a: Workspace, b: Workspace): boolean {
  return JSON.stringify(a.notes) === JSON.stringify(b.notes) && JSON.stringify(a.folders) === JSON.stringify(b.folders);
}

function remove(keys: string[], storage: StorageLike) {
  for (const key of keys) {
    try {
      storage.removeItem(key);
    } catch {
      /* nothing more we can do; the data is already safely in IndexedDB */
    }
  }
}

export async function migrateLocalStorage(storage: StorageLike = browserStorage()): Promise<MigrationOutcome> {
  const legacy = firstPresent(NOTES_KEYS, storage);
  const legacyAi = firstPresent(AI_LOCAL_KEYS, storage);

  let existing: Workspace | null = null;
  try {
    existing = await readDoc<Workspace>(WORKSPACE_KEY);
  } catch {
    existing = null;
  }

  if (existing && Array.isArray(existing.notes)) {
    // an earlier run already moved the data: clear leftovers so the stale copy cannot come back
    if (legacy.raw) remove(NOTES_KEYS, storage);
    if (legacyAi.raw) {
      try {
        if (await readDoc(AI_KEY)) remove(AI_LOCAL_KEYS, storage);
      } catch {
        /* leave it */
      }
    }
    return { status: "already-migrated", notes: existing.notes, folders: sanitizeFolders(existing.folders) };
  }

  if (!legacy.raw && !legacyAi.raw) return { status: "nothing-to-migrate" };

  const read = readLegacyWorkspace(legacy.raw);
  if (read.status === "unreadable") {
    return { status: "failed", error: read.error, notes: null, folders: [] };
  }
  // A blob whose records are all unreadable is not an empty notebook. Writing the empty one and deleting
  // the source is how the only copy of a notebook goes, so this refuses and leaves the old copy alone.
  if (read.status === "read" && read.total > 0 && read.notes.length === 0) {
    return {
      status: "failed",
      error: "The notes saved in this browser could not be read, so they were left exactly as they are and nothing was written over them.",
      notes: null,
      folders: [],
    };
  }
  const parsed = read.status === "read" ? { notes: read.notes, folders: read.folders } : null;
  // Records that could not be read keep the old copy where it is: this is the one path that deletes its own
  // source, and a record it could not take is a note that would otherwise be gone for good.
  const leftBehind = read.status === "read" ? read.skipped : [];
  const repairs = read.status === "read" ? read.repairs : { beyondLimit: 0, ids: 0, titles: 0, duplicates: 0 };

  if (parsed) {
    const workspace: Workspace = { notes: parsed.notes, folders: parsed.folders };
    try {
      await writeDoc(WORKSPACE_KEY, workspace);
    } catch (err) {
      return { status: "failed", error: describeStorageError(err), notes: workspace.notes, folders: workspace.folders };
    }
    let readBack: Workspace | null = null;
    try {
      readBack = await readDoc<Workspace>(WORKSPACE_KEY);
    } catch {
      readBack = null;
    }
    if (!readBack || !sameWorkspace(workspace, readBack)) {
      return {
        status: "failed",
        error: "The notes were written but could not be read back, so the old copy was kept.",
        notes: workspace.notes,
        folders: workspace.folders,
      };
    }
  }

  let aiMoved = false;
  if (legacyAi.raw) {
    try {
      await writeDoc(AI_KEY, JSON.parse(legacyAi.raw));
      const readBack = await readDoc(AI_KEY);
      aiMoved = readBack !== null;
    } catch {
      aiMoved = false;
    }
  }

  // Everything is verified in IndexedDB now, so the old copies can go - every record of them. A blob with a
  // record that could not be read keeps its old copy: the note is not in the notebook that was written, and
  // deleting the only other copy would make that permanent.
  if (parsed && leftBehind.length === 0) remove(NOTES_KEYS, storage);
  if (aiMoved) remove(AI_LOCAL_KEYS, storage);

  if (!parsed) return { status: "nothing-to-migrate" };
  const kept = leftBehind.length
    ? `${leftBehind.length} of the ${read.status === "read" ? read.total : leftBehind.length} records in this browser's saved notes could not be read, so the old copy has been left where it is instead of being deleted.`
    : repairs.ids || repairs.titles || repairs.duplicates || repairs.beyondLimit
      ? `Kept every saved note, and repaired ${[
          repairs.beyondLimit ? `${repairs.beyondLimit} past the ${NOTE_LIMIT}-note limit` : "",
          repairs.ids ? `${repairs.ids} with an unusable id` : "",
          repairs.titles ? `${repairs.titles} with no title` : "",
          repairs.duplicates ? `${repairs.duplicates} sharing an id with another note` : "",
        ].filter(Boolean).join(", ")}.`
      : undefined;
  return {
    status: "migrated",
    notes: parsed.notes,
    folders: parsed.folders,
    ...(kept ? { keptSource: kept } : {}),
  };
}

/** Used by "Erase all data": clears the migrated documents and any old keys still lying around. */
export async function clearAllStored(): Promise<void> {
  const storage = browserStorage();
  remove([...NOTES_KEYS, ...AI_LOCAL_KEYS], storage);
  try {
    await deleteDoc(WORKSPACE_KEY);
    await deleteDoc(AI_KEY);
  } catch {
    /* the caller clears the database below anyway */
  }
}

/** ADR-0012 amendment 1, migration rule 3b: preferences that existed before the settings store did.
 *
 *  They would have lived in the old `docs` store under key `settings`, next to the workspace. No shipped
 *  build wrote one, so in practice this finds nothing and the settings store stays empty - but the rule
 *  exists for the device that does have one, and the failure mode it prevents is a preference record
 *  sitting in a store the app no longer reads while the person sees the defaults.
 *
 *  The record is read raw, validated, and written into the settings store. A record that validates with
 *  repairs is written repaired and reported; a record that is not a record at all is left where it is,
 *  untouched, and reported, so it is never silently dropped. The old copy is deleted only after the new
 *  one has been read back.
 */
export type LegacyPrefsOutcome =
  | { status: "none" }
  | { status: "migrated"; problems: SettingsProblem[] }
  | { status: "unreadable"; error: string }
  | { status: "failed"; error: string };

export const LEGACY_SETTINGS_KEY = "settings";

export async function migrateLegacyPreferences(): Promise<LegacyPrefsOutcome> {
  let raw: unknown;
  try {
    raw = await readRecord<unknown>(DOCS, LEGACY_SETTINGS_KEY);
  } catch (err) {
    return { status: "failed", error: describeStorageError(err) };
  }
  if (raw === null || raw === undefined) return { status: "none" };
  if (typeof raw !== "object" || Array.isArray(raw)) {
    // not a preferences record: leave the bytes exactly where they are and let Settings say so
    return { status: "unreadable", error: "An older preferences record on this device could not be read, so MindCraft is running on the defaults. It has been left on the device untouched." };
  }
  const { settings, problems } = validateSettings(raw);
  let written: Settings;
  try {
    written = await writeSettings(settings, settings.rev);
  } catch (err) {
    return { status: "failed", error: describeStorageError(err) };
  }
  // prove it landed before the only other copy goes
  let back: Settings | null = null;
  try {
    back = (await readSettings()).settings;
  } catch {
    back = null;
  }
  if (!back || back.theme !== written.theme || back.accentHue !== written.accentHue) {
    return { status: "failed", error: "The old preferences were copied but could not be read back, so the old copy was kept." };
  }
  try {
    await deleteRecord(DOCS, LEGACY_SETTINGS_KEY);
  } catch {
    /* the new record is verified; a leftover old copy is harmless and the next load will try again */
  }
  return { status: "migrated", problems };
}

/** Erase-all takes the old preferences record with it, so a reset device does not report a problem it
 *  cannot clear. */
export async function clearLegacyPreferences(): Promise<void> {
  try {
    await deleteRecord(DOCS, LEGACY_SETTINGS_KEY);
  } catch {
    /* the settings record itself is deleted by the same erase */
  }
}

export { SETTINGS_KEY };
