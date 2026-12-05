/** One-time move of the notes from localStorage to IndexedDB.

 * The order matters: read the old copy, write it, read it back and compare, and only then delete
 * the old copy. If any step fails the old keys stay where they are, so the next load can try again
 * and nothing is lost in between. A migration that cannot be verified is reported, never assumed.
 */
import { Note, sanitizeFolders, sanitizeNotesWithReport } from "./notes";
import { AI_KEY, DOCS, Workspace, WORKSPACE_KEY, deleteDoc, describeStorageError, readDoc, readRecord, deleteRecord, writeDoc } from "./store";
import { type Settings, type SettingsProblem, SETTINGS_KEY, readSettings, validateSettings, writeSettings } from "./settings";

/** Current and pre-rename keys. The first non-empty one wins. */
export const NOTES_KEYS = ["mindcraft:v1", "mdcraft:v1"];
export const AI_LOCAL_KEYS = ["mindcraft:ai:v1", "mdcraft:ai:v1"];

export type StorageLike = { getItem(key: string): string | null; removeItem(key: string): void };

export type MigrationOutcome =
  | { status: "nothing-to-migrate" }
  | { status: "migrated"; notes: Note[]; folders: string[] }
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

/** Turns the old JSON blob into notes and folders, or null when it is not readable. */
export function parseLegacyWorkspace(raw: string | null): { notes: Note[]; folders: string[] } | null {
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== "object") return null;
    const data = parsed as { notes?: unknown; folders?: unknown };
    if (!Array.isArray(data.notes)) return null;
    // The legacy blob goes through the same repairing parse the load uses. It used to call the dropping
    // parser, so a blank title, an unusable id or a repeated id was thrown away before the repairing load
    // could ever see it, and this is the one-time upgrade of every existing install.
    return {
      notes: sanitizeNotesWithReport(data.notes, { repairBrokenRecords: true }).notes,
      folders: sanitizeFolders(data.folders),
    };
  } catch {
    return null;
  }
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

  const parsed = parseLegacyWorkspace(legacy.raw);
  if (legacy.raw && !parsed) {
    return { status: "failed", error: "The notes saved in this browser could not be read, so they were left untouched.", notes: null, folders: [] };
  }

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

  // Everything is verified in IndexedDB now, so the old copies can go.
  if (parsed) remove(NOTES_KEYS, storage);
  if (aiMoved) remove(AI_LOCAL_KEYS, storage);

  return parsed
    ? { status: "migrated", notes: parsed.notes, folders: parsed.folders }
    : { status: "nothing-to-migrate" };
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
