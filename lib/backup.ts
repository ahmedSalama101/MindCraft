import { type Note, type NoteSkip, sanitizeNotesWithReport, sanitizeFolders } from "./notes";
import { DEFAULT_SETTINGS, type Settings, type SettingsProblem, validateSettings } from "./settings";
import { allFiles, blobToBase64 } from "./attachments";
import { type Revision, sanitizeRevisions } from "./revisions";
import { cleanSpaceName } from "./spaces";

/** One file, everything in it: notes, folders and the attachment bytes.
 *  Base64 in JSON rather than a zip so a phone needs one file and one tap to restore,
 *  and so backups written before attachments existed still import. */
export type BackupFile = { id: string; name: string; type: string; size: number; data: string };

/** One notebook in a file, with the space it belongs to. `deletedAt` is carried so a space that was in
 *  the deleted list comes back deleted rather than silently reappearing. */
export type BackupSpace = {
  id: string;
  name: string;
  created: number;
  deletedAt?: number;
  notes: Note[];
  folders: string[];
};

/** The one-notebook format, which is what a device that has not been split into spaces writes and what a
 *  version 1, 2 or 3 file is read as. Kept as its own type because it is still a real file: a version 4
 *  backup restores into the space that is open. */
export type BackupV4 = {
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

/** The current format (ADR-0024): every space the device holds, plus which one was open.
 *
 *  `currentSpaceId` is written so the file says what the person was working in, and it is deliberately
 *  **not** applied on restore: a restore must not move someone to a different space than the one they
 *  are in. It is a statement about the device the file came from, not an instruction for the one it
 *  lands on. */
export type BackupV5 = {
  app: "mindcraft";
  version: 5;
  exported: string;
  spaces: BackupSpace[];
  currentSpaceId: string;
  files: BackupFile[];
  revisions: Record<string, Revision[]>;
  settings: Settings;
};

export type Backup = BackupV5;

/** The newest format this build reads and writes. */
export const BACKUP_VERSION = 5;
/** The single-notebook format `buildBackup` writes. It is not deprecated: a device with one space has one
 *  notebook, and a version 4 file restores into whatever space is open. The spaces path writes version 5
 *  (`buildSpacesBackup`). */
export const SINGLE_NOTEBOOK_VERSION = 4;

/** How many attachments one import will read. A backup can carry more; the rest are counted as
 *  skipped, so the import never claims to have restored files it did not touch. */
const MAX_BACKUP_FILES = 2000;

/** How many spaces one file may carry. A hostile or damaged file with a hundred thousand entries would
 *  otherwise be a hundred thousand writes; the rest are reported as not taken, never dropped quietly. */
export const MAX_BACKUP_SPACES = 200;

export async function buildBackup(
  notes: Note[],
  folders: string[],
  revisions: Record<string, Revision[]> = {},
  settings: Settings = DEFAULT_SETTINGS
): Promise<{ blob: Blob; fileCount: number; bytes: number }> {
  const { files, bytes } = await packFiles();
  const backup: BackupV4 = {
    app: "mindcraft",
    version: SINGLE_NOTEBOOK_VERSION,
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

/** Every space, in one file. This is the export a device with spaces writes; the caller passes the
 *  records it read, so the file is exactly what the device holds rather than what one screen is showing. */
export async function buildSpacesBackup(
  spaces: BackupSpace[],
  revisions: Record<string, Revision[]> = {},
  settings: Settings = DEFAULT_SETTINGS,
  currentSpaceId = ""
): Promise<{ blob: Blob; fileCount: number; bytes: number }> {
  const { files, bytes } = await packFiles();
  const backup: BackupV5 = {
    app: "mindcraft",
    version: BACKUP_VERSION,
    exported: new Date().toISOString(),
    spaces,
    currentSpaceId,
    files,
    revisions,
    settings,
  };
  const blob = new Blob([JSON.stringify(backup)], { type: "application/json" });
  return { blob, fileCount: files.length, bytes };
}

/** The attachment bytes, shared by both formats: a file belongs to the device, not to a space. */
async function packFiles(): Promise<{ files: BackupFile[]; bytes: number }> {
  const stored = await allFiles();
  const files: BackupFile[] = [];
  let bytes = 0;
  for (const f of stored) {
    const data = await blobToBase64(f.blob);
    bytes += f.blob.size;
    files.push({ id: f.id, name: f.name, type: f.type, size: f.blob.size, data });
  }
  return { files, bytes };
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

/** One space as a file carries it. An empty id means "the space that is open": a version 1, 2, 3 or 4
 *  file has one notebook and no spaces, so restoring it lands in whatever space the person is in. */
export type IncomingSpace = {
  id: string;
  name: string;
  created: number;
  deletedAt?: number;
  notes: Note[];
  folders: string[];
  /** How many notes the file listed for this space, and why any of them were not taken. */
  noteCount: number;
  noteSkips: NoteSkip[];
  keptDuplicates: { title: string }[];
};

/** A file read for a restore that can put several spaces back. `parseBackup` is the one-notebook reader
 *  and refuses a spaces file rather than importing one space of it and calling that a restore. */
export type ParsedSpacesBackup = {
  version: 1 | 2 | 3 | 4 | 5;
  spaces: IncomingSpace[];
  /** Which space the file says was open. Written by the export and deliberately not applied on restore. */
  currentSpaceId: string;
  files: PackedFile[];
  skippedFiles: number;
  revisions: Record<string, Revision[]>;
  settings: Settings;
  settingsProblems: SettingsProblem[];
  settingsInFile: boolean;
  /** Spaces in the file that could not be read, in words the restore can show. */
  spaceProblems: string[];
};

const SPACE_ID = /^[A-Za-z0-9_-]{1,100}$/;

type ReadBackup = {
  version: 1 | 2 | 3 | 4 | 5;
  files: PackedFile[];
  skippedFiles: number;
  revisions: Record<string, Revision[]>;
  settings: Settings;
  settingsProblems: SettingsProblem[];
  settingsInFile: boolean;
  notes: Note[];
  folders: string[];
  noteCount: number;
  noteSkips: NoteSkip[];
  keptDuplicates: { title: string }[];
  spaces: IncomingSpace[];
  currentSpaceId: string;
  spaceProblems: string[];
};

/** The one reader both entry points use: every field validated, every refusal a sentence. Nothing here
 *  touches the device, so a file that fails costs nothing. */
function readBackup(text: string): ReadBackup {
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
  // A file written by a newer build is refused rather than read as version 1: the version 1 path would
  // import the notes and quietly drop everything the newer format added, which is the one thing a restore
  // must not do. Anything that is not a number this build knows is a version 1 file, which is how the
  // oldest backups have always been read.
  if (typeof d.version === "number" && d.version > BACKUP_VERSION) {
    throw new BackupError(
      `That backup was written by a newer version of MindCraft (format ${d.version}, this build reads up to ${BACKUP_VERSION}). Update the app, then import it again.`,
    );
  }
  const version: 1 | 2 | 3 | 4 | 5 = d.version === 5 ? 5 : d.version === 4 ? 4 : d.version === 3 ? 3 : d.version === 2 ? 2 : 1;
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
  const prefs = version >= 4 ? validateSettings(d.settings) : { settings: DEFAULT_SETTINGS, problems: [] as SettingsProblem[] };

  const base = {
    version,
    files,
    skippedFiles,
    revisions,
    settings: prefs.settings,
    settingsProblems: prefs.problems,
    settingsInFile: version >= 4,
  };

  if (version === 5) {
    if (!Array.isArray(d.spaces)) throw new BackupError("That backup says it holds separate spaces but has no list of them, so nothing was imported.");
    const spaces: IncomingSpace[] = [];
    const spaceProblems: string[] = [];
    const seen = new Set<string>();
    const listed = d.spaces as unknown[];
    for (const [index, entry] of listed.slice(0, MAX_BACKUP_SPACES).entries()) {
      const where = `space ${index + 1}`;
      if (!entry || typeof entry !== "object" || Array.isArray(entry)) { spaceProblems.push(`${where} is not a space`); continue; }
      const s = entry as Record<string, unknown>;
      const id = typeof s.id === "string" ? s.id.trim() : "";
      if (!SPACE_ID.test(id)) { spaceProblems.push(`${where} has no usable id`); continue; }
      if (seen.has(id)) { spaceProblems.push(`${where} repeats the id of an earlier space, so it was not read again`); continue; }
      if (!Array.isArray(s.notes)) { spaceProblems.push(`${where} has no list of notes`); continue; }
      seen.add(id);
      const name = cleanSpaceName(s.name);
      if (!name) spaceProblems.push(`${where} had no name, so it is being called "${IMPORTED_SPACE_NAME}"`);
      const created = typeof s.created === "number" && Number.isFinite(s.created) ? s.created : 0;
      if (created === 0) spaceProblems.push(`${where} had no created time`);
      let deletedAt: number | undefined;
      if (s.deletedAt !== undefined) {
        if (typeof s.deletedAt === "number" && Number.isFinite(s.deletedAt) && s.deletedAt > 0) deletedAt = s.deletedAt;
        else spaceProblems.push(`${where} had a deleted time that is not a time, so it is restored as a live space`);
      }
      // an import refuses a note it cannot hold instead of keeping a shortened copy of it, and keeps both
      // notes when the file lists the same id twice rather than dropping one without saying which
      const report = sanitizeNotesWithReport(s.notes, { refuseOversized: true, keepDuplicateIds: true, stripProvenance: true });
      spaces.push({
        id,
        name: name || IMPORTED_SPACE_NAME,
        created,
        ...(deletedAt !== undefined ? { deletedAt } : {}),
        notes: report.notes,
        folders: sanitizeFolders(s.folders),
        noteCount: report.total,
        noteSkips: report.skips,
        keptDuplicates: report.keptCopies,
      });
    }
    if (listed.length > MAX_BACKUP_SPACES) {
      spaceProblems.push(`${listed.length - MAX_BACKUP_SPACES} more space${listed.length - MAX_BACKUP_SPACES === 1 ? " was" : "s were"} in the file and not read`);
    }
    if (spaces.length === 0) throw new BackupError("That backup holds no space this build could read, so nothing was imported.");
    const currentSpaceId = typeof d.currentSpaceId === "string" && SPACE_ID.test(d.currentSpaceId.trim()) ? d.currentSpaceId.trim() : "";
    return {
      ...base,
      notes: [],
      folders: [],
      noteCount: spaces.reduce((total, space) => total + space.noteCount, 0),
      noteSkips: spaces.flatMap((space) => space.noteSkips),
      keptDuplicates: spaces.flatMap((space) => space.keptDuplicates),
      spaces,
      currentSpaceId,
      spaceProblems,
    };
  }

  if (!Array.isArray(d.notes)) {
    throw new BackupError("That backup has no notes in it.");
  }
  const notesReport = sanitizeNotesWithReport(d.notes, { refuseOversized: true, keepDuplicateIds: true, stripProvenance: true });
  return {
    ...base,
    notes: notesReport.notes,
    folders: sanitizeFolders(d.folders),
    noteCount: notesReport.total,
    noteSkips: notesReport.skips,
    keptDuplicates: notesReport.keptCopies,
    spaces: [],
    currentSpaceId: "",
    spaceProblems: [],
  };
}

/** The name a space gets when the file listed it without one. It is shown, never hidden, and the restore
 *  reports the repair so the person can rename it. */
export const IMPORTED_SPACE_NAME = "Imported space";

/** Reads a one-notebook backup, old or new, without touching the device. A version 5 file is refused here
 *  rather than read as one space: importing one space out of a file that holds several would be a partial
 *  restore reported as a whole one. `parseSpacesBackup` is the reader that puts all of them back. */
export function parseBackup(text: string): ParsedBackup {
  const read = readBackup(text);
  if (read.version === 5) {
    throw new BackupError(
      "That backup holds separate spaces. This screen restores a single notebook, so nothing was imported; use the spaces restore instead.",
    );
  }
  return {
    version: read.version,
    notes: read.notes,
    noteCount: read.noteCount,
    noteSkips: read.noteSkips,
    keptDuplicates: read.keptDuplicates,
    folders: read.folders,
    files: read.files,
    revisions: read.revisions,
    skippedFiles: read.skippedFiles,
    settings: read.settings,
    settingsProblems: read.settingsProblems,
    settingsInFile: read.settingsInFile,
  };
}

/** Reads any backup this build knows for a restore that can put several spaces back. A version 1 to 4 file
 *  becomes one space with an empty id, which the restore lands in the space that is open: that is the
 *  least surprising thing to do with a file written before spaces existed. */
export function parseSpacesBackup(text: string): ParsedSpacesBackup {
  const read = readBackup(text);
  const spaces: IncomingSpace[] =
    read.version === 5
      ? read.spaces
      : [
          {
            id: "",
            name: "",
            created: 0,
            notes: read.notes,
            folders: read.folders,
            noteCount: read.noteCount,
            noteSkips: read.noteSkips,
            keptDuplicates: read.keptDuplicates,
          },
        ];
  return {
    version: read.version,
    spaces,
    currentSpaceId: read.currentSpaceId,
    files: read.files,
    skippedFiles: read.skippedFiles,
    revisions: read.revisions,
    settings: read.settings,
    settingsProblems: read.settingsProblems,
    settingsInFile: read.settingsInFile,
    spaceProblems: read.spaceProblems,
  };
}
