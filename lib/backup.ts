import { type Note, type NoteSkip, sanitizeNotesWithReport, sanitizeFolders } from "./notes";
import { DEFAULT_SETTINGS, type Settings, type SettingsProblem, validateSettings } from "./settings";
import { allFiles, blobToBase64 } from "./attachments";
import { type Revision, sanitizeRevisions } from "./revisions";

/** One file, everything in it: notes, folders and the attachment bytes.
 *  Base64 in JSON rather than a zip so a phone needs one file and one tap to restore,
 *  and so backups written before attachments existed still import. */
export type BackupFile = { id: string; name: string; type: string; size: number; data: string };
export type Backup = {
  app: "mindcraft";
  version: 4;
  exported: string;
  notes: Note[];
  folders: string[];
  files: BackupFile[];
  /** Local version history, so restoring a backup does not silently lose it. */
  revisions: Record<string, Revision[]>;
  /** The device's preferences, so a restore on a new phone brings back the interface too. Version 4
   *  added this field; a version 1, 2 or 3 file restores with the defaults (ADR-0012 amendment 1). */
  settings: Settings;
};

export const BACKUP_VERSION = 4;

/** How many attachments one import will read. A backup can carry more; the rest are counted as
 *  skipped, so the import never claims to have restored files it did not touch. */
const MAX_BACKUP_FILES = 2000;

export async function buildBackup(
  notes: Note[],
  folders: string[],
  revisions: Record<string, Revision[]> = {},
  settings: Settings = DEFAULT_SETTINGS
): Promise<{ blob: Blob; fileCount: number; bytes: number }> {
  const stored = await allFiles();
  const files: BackupFile[] = [];
  let bytes = 0;
  for (const f of stored) {
    const data = await blobToBase64(f.blob);
    bytes += f.blob.size;
    files.push({ id: f.id, name: f.name, type: f.type, size: f.blob.size, data });
  }
  const backup: Backup = {
    app: "mindcraft",
    version: BACKUP_VERSION,
    exported: new Date().toISOString(),
    notes,
    folders,
    files,
    revisions,
    settings,
  };
  const blob = new Blob([JSON.stringify(backup)], { type: "application/json" });
  return { blob, fileCount: files.length, bytes };
}

/** A file inside a backup, as it is written to disk: base64 bytes, nothing else. */
export type PackedFile = { id: string; name: string; type: string; data: string };

export type ParsedBackup = {
  version: 1 | 2 | 3 | 4;
  notes: Note[];
  folders: string[];
  files: PackedFile[];
  /** Empty for backups written before version 3. */
  revisions: Record<string, Revision[]>;
  /** Files that were in the backup but could not be used (bad id, no bytes, or too large). */
  skippedFiles: number;
  /** How many notes the file listed, and why any of them were not taken. */
  noteCount: number;
  noteSkips: NoteSkip[];
  /** Notes the file listed twice, which are kept as copies under new ids. Their titles, so the import
   *  can name them instead of reporting a bare count. */
  keptDuplicates: { title: string }[];
  /** The preferences the file carried, validated. A file that predates version 4 restores with the
   *  defaults, and a file whose preferences cannot be read still restores its notes: a preference is not
   *  a reason to refuse a notebook. */
  settings: Settings;
  /** What had to be repaired in the file's preferences, so the import can say so. */
  settingsProblems: SettingsProblem[];
  /** False for a version 1, 2 or 3 file, which has no preferences in it. */
  settingsInFile: boolean;
};

/** Only the version logs of notes this import brought in. A file cannot rewrite the history of a note it
 *  never imported, or the person could later "restore a version" they never wrote. */
export function revisionsForImport(revisions: Record<string, Revision[]>, addedIds: Iterable<string>) {
  const own = new Set(addedIds);
  return Object.fromEntries(Object.entries(revisions).filter(([id]) => own.has(id)));
}

/** Anything wrong with an imported file, in words a person can read. */
export class BackupError extends Error {}

const FILE_ID = /^[a-z0-9]{4,64}$/i;
const MAX_FILE_CHARS = 200_000_000;

/** Reads a backup file, old or new, without touching the device. Version 1 backups (notes and folders
 *  only) and version 2 backups (with attachment bytes) both work; a corrupt file says why instead of
 *  half-importing. Every field is validated, so a hostile file cannot carry anything else in. */
export function parseBackup(text: string): ParsedBackup {
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    throw new BackupError("That file is not a MindCraft backup: it is not valid JSON.");
  }
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    throw new BackupError("That file is not a MindCraft backup.");
  }
  const d = raw as Record<string, unknown>;
  if (d.app !== "mindcraft" && d.app !== "mdcraft") {
    throw new BackupError("That file is not a MindCraft backup.");
  }
  if (!Array.isArray(d.notes)) {
    throw new BackupError("That backup has no notes in it.");
  }
  // A file written by a newer build is refused rather than read as version 1: the version 1 path would
  // import the notes and quietly drop everything the newer format added, which is the one thing a restore
  // must not do. Anything that is not a number this build knows is a version 1 file, which is how the
  // oldest backups have always been read.
  if (typeof d.version === "number" && d.version > BACKUP_VERSION) {
    throw new BackupError(
      `That backup was written by a newer version of MindCraft (format ${d.version}, this build reads up to ${BACKUP_VERSION}). Update the app, then import it again.`,
    );
  }
  const version: 1 | 2 | 3 | 4 = d.version === 4 ? 4 : d.version === 3 ? 3 : d.version === 2 ? 2 : 1;
  const files: PackedFile[] = [];
  let skippedFiles = 0;
  if (version >= 2 && Array.isArray(d.files)) {
    for (const rec of d.files.slice(0, MAX_BACKUP_FILES)) {
      if (!rec || typeof rec !== "object") { skippedFiles++; continue; }
      const r = rec as Record<string, unknown>;
      const id = typeof r.id === "string" && FILE_ID.test(r.id) ? r.id : "";
      const data = typeof r.data === "string" && r.data.length <= MAX_FILE_CHARS ? r.data : "";
      if (!id || !data) { skippedFiles++; continue; }
      files.push({
        id,
        name: (typeof r.name === "string" ? r.name : "file").slice(0, 200),
        type: (typeof r.type === "string" ? r.type : "").slice(0, 120),
        data,
      });
    }
  }
  // a backup can carry more files than one import reads; the rest are counted, never silently dropped
  if (Array.isArray(d.files)) skippedFiles += Math.max(0, d.files.length - MAX_BACKUP_FILES);
  const revisions = version >= 3 ? sanitizeRevisions(d.revisions) : {};
  // an import refuses a note it cannot hold instead of keeping a shortened copy of it, and keeps both
  // notes when the file lists the same id twice rather than dropping one without saying which
  const notesReport = sanitizeNotesWithReport(d.notes, { refuseOversized: true, keepDuplicateIds: true, stripProvenance: true });
  const prefs = version === 4 ? validateSettings(d.settings) : { settings: DEFAULT_SETTINGS, problems: [] as SettingsProblem[] };
  return {
    version,
    notes: notesReport.notes,
    noteCount: notesReport.total,
    noteSkips: notesReport.skips,
    keptDuplicates: notesReport.keptCopies,
    folders: sanitizeFolders(d.folders),
    files,
    revisions,
    skippedFiles,
    settings: prefs.settings,
    settingsProblems: prefs.problems,
    settingsInFile: version === 4,
  };
}
