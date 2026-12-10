import { type Note, type NoteRepairs, type NoteSkip, sanitizeNotesWithReport, sanitizeFolders } from "./notes";
import { DEFAULT_SETTINGS, type Settings, type SettingsProblem, validateSettings } from "./settings";
import { allFiles, blobToBase64 } from "./attachments";
import { type Revision, sanitizeRevisions } from "./revisions";
import { cleanSpaceName } from "./spaces";
import { NOTE_CONTENT_LIMIT } from "./limits";
import {
  BACKUP_VERSION,
  BackupError,
  MAX_BACKUP_FILES,
  MAX_BACKUP_SPACES,
  type CheckedFile,
  checkBackupFile,
  missingAttachmentRefs,
} from "./import-check";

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

/** The newest format this build reads and writes, and the caps on what one file may carry. They live in
 *  `lib/import-check.ts`, which is what enforces them, and are re-exported here because this module is what
 *  callers already import. */
export { BACKUP_VERSION, BackupError, MAX_BACKUP_FILES, MAX_BACKUP_SPACES } from "./import-check";
/** The single-notebook format `buildBackup` writes. It is not deprecated: a device with one space has one
 *  notebook, and a version 4 file restores into whatever space is open. The spaces path writes version 5
 *  (`buildSpacesBackup`). */
export const SINGLE_NOTEBOOK_VERSION = 4;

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
  /** Attachment ids the file's notes point at that the file carries no bytes for. The notes still come in
   *  (the device the file came from had those references dangling already), but the import says how many, so
   *  a missing picture is never something a person finds later by opening the note. */
  missingRefs: string[];
  /** How many notes the file listed, and why any of them were not taken. */
  noteCount: number;
  noteSkips: NoteSkip[];
  /** Notes the file listed twice, which are kept as copies under new ids. Their titles, so the import
   *  can name them instead of reporting a bare count. */
  keptDuplicates: { title: string }[];
  /** What had to be repaired to keep every note: a missing id, a missing title, a note past the limit. */
  repairs: NoteRepairs;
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
  /** What had to be repaired to keep every note in this space, so the restore can say so. */
  repairs: NoteRepairs;
};

/** A file read for a restore that can put several spaces back. `parseBackup` is the one-notebook reader
 *  and refuses a spaces file rather than importing one space of it and calling that a restore. */
export type ParsedSpacesBackup = {
  version: 1 | 2 | 3 | 4 | 5;
  spaces: IncomingSpace[];
  /** Which space the file says was open. Written by the export and deliberately not applied on restore. */
  currentSpaceId: string;
  files: PackedFile[];
  /** Attachment ids the file's notes point at that the file carries no bytes for. */
  missingRefs: string[];
  revisions: Record<string, Revision[]>;
  settings: Settings;
  settingsProblems: SettingsProblem[];
  settingsInFile: boolean;
  /** Spaces in the file that could not be read, in words the restore can show. */
  spaceProblems: string[];
};

/** How the readers below hand notes to the one sanitizer, so every path reads a record the same way. A
 *  record past the limit is kept: the 5,000-note limit is about how many notes the app will create, not how
 *  many it will read, and a device holding more than that is a real device with a real backup. A repeated id
 *  becomes a copy, which loses nothing. Provenance fields are dropped: a file does not get to say its note
 *  is already a copy of something. */
const IMPORT_OPTIONS = { refuseOversized: true, keepDuplicateIds: true, stripProvenance: true, repairBrokenRecords: true } as const;

/** A note the file cannot hold is a reason to refuse the file, not to import the rest of it. The person
 *  asked for their notebook back; handing them most of it and a count is how a note goes missing quietly. */
function refuseSkips(skips: NoteSkip[], where: string): never {
  const tooLarge = skips.filter((skip) => skip.reason === "content too large");
  if (tooLarge.length) {
    const named = tooLarge
      .slice(0, 3)
      .map((skip) => `"${skip.title ?? "untitled"}" is ${(skip.size ?? 0).toLocaleString()} characters`)
      .join(", ");
    const more = tooLarge.length > 3 ? ` and ${tooLarge.length - 3} more` : "";
    throw new BackupError(
      `That backup holds ${tooLarge.length === 1 ? "a note" : `${tooLarge.length} notes`} too large to keep: ${named}${more}, and a note holds ${NOTE_CONTENT_LIMIT.toLocaleString()}. Nothing was imported, so nothing on this device has changed.`,
    );
  }
  const reasons = Array.from(new Set(skips.map((skip) => skip.reason))).join(", ");
  throw new BackupError(
    `That backup is damaged: ${skips.length} of the ${where} could not be read (${reasons}). Nothing was imported, so nothing on this device has changed.`,
  );
}

type ReadBackup = {
  version: 1 | 2 | 3 | 4 | 5;
  files: PackedFile[];
  revisions: Record<string, Revision[]>;
  settings: Settings;
  settingsProblems: SettingsProblem[];
  settingsInFile: boolean;
  notes: Note[];
  folders: string[];
  noteCount: number;
  noteSkips: NoteSkip[];
  keptDuplicates: { title: string }[];
  repairs: NoteRepairs;
  spaces: IncomingSpace[];
  currentSpaceId: string;
  spaceProblems: string[];
  /** True when the file did not say which format it is and its shape decided. */
  versionInferred: boolean;
};

/** The one reader both entry points use. The file is checked whole by `checkBackupFile` before any of it is
 *  read, and a note the file cannot hold refuses the file. Nothing here touches the device, so a file that
 *  fails costs nothing. */
function readBackup(text: string): ReadBackup {
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    // A file cut off while it was being copied or saved is the commonest way an import goes wrong, and it
    // looks exactly like this: valid up to a point, then nothing.
    throw new BackupError(
      "That file is not a MindCraft backup: it is not valid JSON. A file that was cut short while it was copied or saved looks like this, so nothing was imported.",
    );
  }
  const file = checkBackupFile(raw);
  const version = file.version;
  const files: PackedFile[] = file.files.map((checked: CheckedFile) => ({
    id: checked.id,
    name: checked.name,
    type: checked.type,
    data: checked.data,
  }));
  const revisions = version >= 3 ? sanitizeRevisions(file.revisions) : {};
  // A preference is never a reason to refuse a notebook: the defaults take its place and the import says
  // which preferences it could not read.
  const prefs = version >= 4 ? validateSettings(file.settings) : { settings: DEFAULT_SETTINGS, problems: [] as SettingsProblem[] };

  const base = {
    version,
    files,
    revisions,
    settings: prefs.settings,
    settingsProblems: prefs.problems,
    settingsInFile: version >= 4,
    versionInferred: file.versionInferred,
  };

  if (version === 5) {
    const spaces: IncomingSpace[] = [];
    const spaceProblems: string[] = [];
    for (const [index, entry] of file.spaces.entries()) {
      const s = entry as Record<string, unknown>;
      const id = (s.id as string).trim();
      const where = `space ${index + 1}`;
      const name = cleanSpaceName(s.name);
      if (!name) spaceProblems.push(`${where} had no name, so it is being called "${IMPORTED_SPACE_NAME}"`);
      const created = typeof s.created === "number" && Number.isFinite(s.created) && s.created > 0 ? s.created : 0;
      if (created === 0) spaceProblems.push(`${where} had no created time`);
      let deletedAt: number | undefined;
      if (s.deletedAt !== undefined) {
        if (typeof s.deletedAt === "number" && Number.isFinite(s.deletedAt) && s.deletedAt > 0) deletedAt = s.deletedAt;
        else spaceProblems.push(`${where} had a deleted time that is not a time, so it is restored as a live space`);
      }
      const report = sanitizeNotesWithReport(s.notes, IMPORT_OPTIONS);
      if (report.skips.length) refuseSkips(report.skips, `notes of ${where}`);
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
        repairs: report.repairs,
      });
    }
    return {
      ...base,
      notes: [],
      folders: [],
      noteCount: spaces.reduce((total, space) => total + space.noteCount, 0),
      noteSkips: spaces.flatMap((space) => space.noteSkips),
      keptDuplicates: spaces.flatMap((space) => space.keptDuplicates),
      repairs: sumRepairs(spaces.map((space) => space.repairs)),
      spaces,
      currentSpaceId: file.currentSpaceId,
      spaceProblems,
    };
  }

  const notesReport = sanitizeNotesWithReport(file.notes, IMPORT_OPTIONS);
  if (notesReport.skips.length) refuseSkips(notesReport.skips, `${notesReport.total} notes in the file`);
  return {
    ...base,
    notes: notesReport.notes,
    folders: sanitizeFolders(file.folders),
    noteCount: notesReport.total,
    noteSkips: notesReport.skips,
    keptDuplicates: notesReport.keptCopies,
    repairs: notesReport.repairs,
    spaces: [],
    currentSpaceId: "",
    spaceProblems: [],
  };
}

const sumRepairs = (all: NoteRepairs[]): NoteRepairs => ({
  beyondLimit: all.reduce((n, r) => n + r.beyondLimit, 0),
  ids: all.reduce((n, r) => n + r.ids, 0),
  titles: all.reduce((n, r) => n + r.titles, 0),
  duplicates: all.reduce((n, r) => n + r.duplicates, 0),
});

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
    repairs: read.repairs,
    folders: read.folders,
    files: read.files,
    missingRefs: missingAttachmentRefs(read.notes, read.files),
    revisions: read.revisions,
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
            repairs: read.repairs,
          },
        ];
  return {
    version: read.version,
    spaces,
    currentSpaceId: read.currentSpaceId,
    files: read.files,
    missingRefs: missingAttachmentRefs(spaces.flatMap((space) => space.notes), read.files),
    revisions: read.revisions,
    settings: read.settings,
    settingsProblems: read.settingsProblems,
    settingsInFile: read.settingsInFile,
    spaceProblems: read.spaceProblems,
  };
}
