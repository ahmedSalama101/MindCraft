/** The gate every file passes before the device is touched.
 *
 *  `lib/backup.ts` reads a file and `lib/restore.ts` writes what it read. This module sits in front of both
 *  and answers one question about the raw JSON: is this whole file what it says it is? It either passes the
 *  file through, or throws a `BackupError` whose sentence names the thing that is wrong and where it is.
 *
 *  The rule it exists for: a file is accepted whole or not at all. Nothing here writes, so a refusal costs
 *  nothing; the caller can say what was wrong and leave the device exactly as it was.
 *
 *  What is refused, and why each one used to be a silent loss:
 *
 *  - a format number that is not a number this build writes. `version: "4"` used to be read as version 1,
 *    which imported the notes and dropped every attached file and the version history without a word;
 *  - a field of the wrong type. A note whose `content` was a number used to come in as an empty note: the
 *    title arrived, the text did not, and nothing said so;
 *  - a record that is not a note at all. Those used to be counted and skipped, so the import reported a
 *    smaller number and the person had to work out which note was missing;
 *  - a file record whose bytes cannot be rebuilt, or are shorter than the size the record gives: that is a
 *    backup cut off in the middle, and the note that used it would have come in pointing at nothing;
 *  - a file whose contents contradict the format it declares: spaces in a file that calls itself version 4,
 *    attached files in one that calls itself version 1, history in one that predates history.
 *
 *  What is deliberately not refused:
 *
 *  - a file with no format number at all. Every backup written before version 1 was numbered looks like
 *    that, so the shape decides instead, and the caller is told the file did not say;
 *  - preferences that cannot be read. A preference is not a reason to refuse a notebook (ADR-0012
 *    amendment 1): the notes land and the settings screen says what was reset;
 *  - a note with no usable id or no title. Those are repaired and reported, not refused: the note's text is
 *    intact, and a fresh id or a title taken from its own first line keeps it (lib/notes.ts does that work);
 *  - the same note id listed twice in one file. The second is kept as a marked copy, which loses nothing.
 */
import { MAX_ATTACHMENT_BYTES } from "./attachments";
import { NOTE_CONTENT_LIMIT } from "./limits";

/** Anything wrong with an imported file, in words a person can read. */
export class BackupError extends Error {}

/** The newest format this build reads and writes. Kept here because the check is what enforces it. */
export const BACKUP_VERSION = 5;

/** How many attachments one import will read. A file can carry more; refusing is the honest answer, because
 *  the notes that use the rest would otherwise arrive pointing at bytes that were never written. */
export const MAX_BACKUP_FILES = 2000;

/** How many spaces one file may carry. Same reasoning: a file past this is refused whole rather than
 *  imported in part. */
export const MAX_BACKUP_SPACES = 200;

const FILE_ID = /^[a-z0-9]{4,64}$/i;
const NOTE_ID = /^[a-z0-9]{4,32}$/i;
const SPACE_ID = /^[A-Za-z0-9_-]{1,100}$/;
/** Base64 as `FileReader` writes it: no whitespace, one of two padding characters at the end. */
const BASE64 = /^[A-Za-z0-9+/]*={0,2}$/;

/** A file record that has been checked, with the base64 kept as it is (the caller decodes it). */
export type CheckedFile = { id: string; name: string; type: string; data: string; size: number };

/** A file that passed the gate. `notes` and `spaces` are still the raw records: they are shape-checked
 *  here and normalized by the readers, so there is one place that turns a record into a Note. */
export type CheckedBackup = {
  version: 1 | 2 | 3 | 4 | 5;
  /** True when the file did not say which format it is and its shape decided. */
  versionInferred: boolean;
  notes: unknown[];
  spaces: unknown[];
  folders: unknown[];
  files: CheckedFile[];
  revisions: Record<string, unknown[]>;
  settings: unknown;
  currentSpaceId: string;
};

const isObject = (v: unknown): v is Record<string, unknown> =>
  !!v && typeof v === "object" && !Array.isArray(v);

/** How a value is described in a sentence. Kept short: it follows "which is" or "is not". */
function describeValue(v: unknown): string {
  if (v === null) return "empty";
  if (Array.isArray(v)) return "a list";
  if (typeof v === "string") return `"${v.length > 20 ? `${v.slice(0, 20)}…` : v}"`;
  if (typeof v === "number") return String(v);
  if (typeof v === "boolean") return String(v);
  return `a ${typeof v}`;
}

/** The sentence every refusal ends with, so a person knows the device was not touched. */
const NOTHING_WRITTEN = "Nothing was imported, so nothing on this device has changed.";

/** A note's name for a sentence, short enough to sit inside one. */
function noteName(record: unknown, index: number): string {
  const title = isObject(record) && typeof record.title === "string" ? record.title.trim() : "";
  if (!title) return `the note at position ${index + 1}`;
  return `the note "${title.length > 40 ? `${title.slice(0, 40)}…` : title}"`;
}

/** Checks one field of a record when it is present. A field that is absent is the readers' business: an
 *  old file may not have it, and the reader gives it a default. A field that is there and is the wrong
 *  type is damage, because the reader would replace it with that default and lose what it held. */
function checkField(
  record: Record<string, unknown>,
  field: string,
  kind: "text" | "number",
  where: string,
): void {
  const value = record[field];
  if (value === undefined) return;
  const ok = kind === "text" ? typeof value === "string" : typeof value === "number" && Number.isFinite(value);
  if (ok) return;
  const expected = kind === "text" ? "text" : "a number";
  throw new BackupError(
    `That backup is damaged: ${where} has a ${field} that is not ${expected} (it is ${describeValue(value)}). ${NOTHING_WRITTEN}`,
  );
}

/** Checks one note record. `notes.ts` normalizes what passes: it mints an id for a note that has none,
 *  titles a note from its own first line, and keeps a repeated id as a copy. */
function checkNote(record: unknown, index: number, where?: string): void {
  const at = where ?? noteName(record, index);
  if (!isObject(record)) {
    throw new BackupError(`That backup is damaged: ${at} is not a note (it is ${describeValue(record)}). ${NOTHING_WRITTEN}`);
  }
  checkField(record, "id", "text", at);
  checkField(record, "title", "text", at);
  checkField(record, "content", "text", at);
  checkField(record, "folder", "text", at);
  checkField(record, "created", "number", at);
  checkField(record, "updated", "number", at);
  checkField(record, "deletedAt", "number", at);
  checkField(record, "favouritedAt", "number", at);
}

/** How many bytes a base64 string stands for, or null when it is not base64 at all. A length that is not a
 *  multiple of four is a string cut in the middle, which is what a backup interrupted while it was copied
 *  looks like. */
function decodedBytes(data: string): number | null {
  if (data.length % 4 !== 0 || !BASE64.test(data)) return null;
  const padding = data.endsWith("==") ? 2 : data.endsWith("=") ? 1 : 0;
  return (data.length / 4) * 3 - padding;
}

/** Checks one attachment record. A record whose bytes cannot be rebuilt is refused rather than counted:
 *  a note that came in pointing at it would open a picture that is not there. */
function checkFile(record: unknown, index: number): CheckedFile {
  const at = `the attached file at position ${index + 1}`;
  if (!isObject(record)) {
    throw new BackupError(`That backup is damaged: ${at} is not a file (it is ${describeValue(record)}). ${NOTHING_WRITTEN}`);
  }
  const id = typeof record.id === "string" && FILE_ID.test(record.id) ? record.id : "";
  if (!id) {
    throw new BackupError(`That backup is damaged: ${at} has no usable id (it is ${describeValue(record.id)}). ${NOTHING_WRITTEN}`);
  }
  checkField(record, "name", "text", at);
  checkField(record, "type", "text", at);
  checkField(record, "size", "number", at);
  const data = record.data;
  if (typeof data !== "string") {
    throw new BackupError(`That backup is damaged: ${at} has no bytes in it. ${NOTHING_WRITTEN}`);
  }
  // How a sentence points at this file: its own name when the record carries one, its position when it does
  // not. A position is not something a person can go and look at, and naming the file is the promise the
  // import report makes, so the name is read before the bytes are judged rather than after.
  const name = typeof record.name === "string" ? record.name : "a file";
  const which = typeof record.name === "string" && record.name.trim() ? `"${record.name.trim()}"` : at;
  const bytes = decodedBytes(data);
  if (bytes === null) {
    throw new BackupError(
      `That backup is damaged: the bytes of ${which} are not readable, so the file was cut short or written by something else. ${NOTHING_WRITTEN}`,
    );
  }
  if (bytes > MAX_ATTACHMENT_BYTES) {
    throw new BackupError(
      `That backup holds "${name}", which is ${(bytes / 1_048_576).toFixed(1)} MB, and a single file can be at most ${MAX_ATTACHMENT_BYTES / 1_048_576} MB. ${NOTHING_WRITTEN}`,
    );
  }
  // The record says how large the file was. Bytes that do not add up to that are a file cut in the middle,
  // even when the remaining base64 is still well formed.
  const declared = typeof record.size === "number" && Number.isFinite(record.size) && record.size >= 0 ? record.size : null;
  if (declared !== null && declared !== bytes) {
    throw new BackupError(
      `That backup is damaged: "${name}" is ${declared.toLocaleString()} bytes in the file's own record but ${bytes.toLocaleString()} here, so it was cut short. ${NOTHING_WRITTEN}`,
    );
  }
  return {
    id,
    name: name.slice(0, 200),
    type: (typeof record.type === "string" ? record.type : "").slice(0, 120),
    data,
    size: bytes,
  };
}

/** Checks the saved versions of notes. A version with a missing field would be restored into the note as
 *  `undefined`, so those records are refused here rather than half-applied later. */
function checkRevisions(raw: unknown): Record<string, unknown[]> {
  if (raw === undefined) return {};
  if (!isObject(raw)) {
    throw new BackupError(`That backup is damaged: its saved versions are ${describeValue(raw)}, not a set of notes. ${NOTHING_WRITTEN}`);
  }
  const out: Record<string, unknown[]> = {};
  for (const [noteId, list] of Object.entries(raw)) {
    if (!NOTE_ID.test(noteId)) {
      throw new BackupError(`That backup is damaged: it holds saved versions under "${noteId}", which is not a note id. ${NOTHING_WRITTEN}`);
    }
    if (!Array.isArray(list)) {
      throw new BackupError(`That backup is damaged: the saved versions for "${noteId}" are ${describeValue(list)}, not a list. ${NOTHING_WRITTEN}`);
    }
    for (const revision of list) {
      if (!isObject(revision)) {
        throw new BackupError(`That backup is damaged: a saved version of "${noteId}" is not a version (it is ${describeValue(revision)}). ${NOTHING_WRITTEN}`);
      }
      checkField(revision, "at", "number", `a saved version of "${noteId}"`);
      checkField(revision, "title", "text", `a saved version of "${noteId}"`);
      checkField(revision, "content", "text", `a saved version of "${noteId}"`);
      checkField(revision, "folder", "text", `a saved version of "${noteId}"`);
      if (typeof revision.content === "string" && revision.content.length > NOTE_CONTENT_LIMIT) {
        throw new BackupError(
          `That backup holds a saved version of "${noteId}" that is ${revision.content.length.toLocaleString()} characters, and a note holds ${NOTE_CONTENT_LIMIT.toLocaleString()}. ${NOTHING_WRITTEN}`,
        );
      }
    }
    out[noteId] = list;
  }
  return out;
}

function checkFolders(raw: unknown): unknown[] {
  if (raw === undefined) return [];
  if (!Array.isArray(raw)) {
    throw new BackupError(`That backup is damaged: its list of folders is ${describeValue(raw)}, not a list. ${NOTHING_WRITTEN}`);
  }
  for (const folder of raw) {
    if (typeof folder !== "string") {
      throw new BackupError(`That backup is damaged: its list of folders holds ${describeValue(folder)}, which is not a folder name. ${NOTHING_WRITTEN}`);
    }
  }
  return raw;
}

/** Which format a file that does not say is, decided by the fields only that format writes. Newest first:
 *  a file carrying spaces is version 5 whatever else it holds, and one carrying history is at least 3. */
function inferVersion(d: Record<string, unknown>): 1 | 2 | 3 | 4 | 5 {
  if (Array.isArray(d.spaces)) return 5;
  if (isObject(d.settings)) return 4;
  if (isObject(d.revisions)) return 3;
  if (Array.isArray(d.files) && d.files.length > 0) return 2;
  return 1;
}

/** The whole gate. Takes the JSON a file parsed to and returns it checked, or throws a sentence saying what
 *  is wrong with it. */
export function checkBackupFile(raw: unknown): CheckedBackup {
  if (!isObject(raw)) throw new BackupError("That file is not a MindCraft backup.");
  if (raw.app !== "mindcraft" && raw.app !== "mdcraft") throw new BackupError("That file is not a MindCraft backup.");

  // A format number that is there and is not a whole number this build knows is damage, not an old file:
  // reading it as version 1 is how a version 4 file lost its attachments and its history without a word.
  const declared = raw.version;
  if (declared !== undefined) {
    if (typeof declared !== "number" || !Number.isInteger(declared) || declared < 1) {
      throw new BackupError(
        `That backup says its format is ${describeValue(declared)}, which is not a format MindCraft writes. ${NOTHING_WRITTEN}`,
      );
    }
    if (declared > BACKUP_VERSION) {
      throw new BackupError(
        `That backup was written by a newer version of MindCraft (format ${declared}, this build reads up to ${BACKUP_VERSION}). Update the app, then import it again.`,
      );
    }
  }
  // A file that does not say which format it is: every backup written before the field existed looks like
  // that. The shape decides, which is how a file that lost only its format number keeps its attachments
  // instead of being read as the oldest format and losing them.
  const versionInferred = declared === undefined;
  const version = (versionInferred ? inferVersion(raw) : declared) as 1 | 2 | 3 | 4 | 5;

  // A file whose contents contradict the format it declares has been through something: the fields that
  // belong to a newer format are exactly the fields an older reader would drop.
  if (version < 5 && Array.isArray(raw.spaces) && raw.spaces.length > 0) {
    throw new BackupError(
      `That backup says it is format ${version}, but it carries separate spaces, which only a newer format holds. ${NOTHING_WRITTEN}`,
    );
  }
  if (version < 2 && Array.isArray(raw.files) && raw.files.length > 0) {
    throw new BackupError(
      `That backup says it is format ${version}, which never carried attached files, but it holds ${raw.files.length} ${raw.files.length === 1 ? "file" : "files"}. ${NOTHING_WRITTEN}`,
    );
  }
  if (version < 3 && isObject(raw.revisions) && Object.keys(raw.revisions).length > 0) {
    throw new BackupError(
      `That backup says it is format ${version}, which never carried saved versions, but it holds version history for ${Object.keys(raw.revisions).length} ${Object.keys(raw.revisions).length === 1 ? "note" : "notes"}. ${NOTHING_WRITTEN}`,
    );
  }

  // The notes come first: a file with no list of them is not a notebook, whatever else it holds.
  const listedNotes: unknown[] = Array.isArray(raw.notes) ? raw.notes : [];
  if (version < 5 && !Array.isArray(raw.notes)) {
    throw new BackupError("That backup has no notes in it.");
  }

  const files: CheckedFile[] = [];
  if (version >= 2) {
    // Every writer from version 2 on writes this list, even when it is empty. A file that has lost it has
    // lost the bytes its notes point at, and the notes would come in with pictures that are not there.
    if (!Array.isArray(raw.files)) {
      throw new BackupError(
        `That backup is damaged: it is format ${version}, which always lists its attached files, and this one has ${raw.files === undefined ? "no list of them" : `${describeValue(raw.files)} where the list should be`}. ${NOTHING_WRITTEN}`,
      );
    }
    const listed = raw.files;
    if (listed.length > MAX_BACKUP_FILES) {
      throw new BackupError(
        `That backup holds ${listed.length.toLocaleString()} attached files, and one import takes at most ${MAX_BACKUP_FILES.toLocaleString()}. ${NOTHING_WRITTEN}`,
      );
    }
    listed.forEach((record, index) => files.push(checkFile(record, index)));
    const ids = new Set<string>();
    for (const file of files) {
      if (ids.has(file.id)) {
        throw new BackupError(`That backup is damaged: it carries two attached files under the id "${file.id}". ${NOTHING_WRITTEN}`);
      }
      ids.add(file.id);
    }
  }

  const revisions = version >= 3 ? checkRevisions(raw.revisions) : {};

  if (version === 5) {
    if (!Array.isArray(raw.spaces)) {
      throw new BackupError("That backup says it holds separate spaces but has no list of them, so nothing was imported.");
    }
    if (raw.spaces.length === 0) {
      throw new BackupError("That backup holds no space in it, so nothing was imported.");
    }
    if (raw.spaces.length > MAX_BACKUP_SPACES) {
      throw new BackupError(
        `That backup holds ${raw.spaces.length.toLocaleString()} spaces, and one import takes at most ${MAX_BACKUP_SPACES.toLocaleString()}. ${NOTHING_WRITTEN}`,
      );
    }
    const seen = new Set<string>();
    raw.spaces.forEach((entry, index) => {
      const where = `space ${index + 1}`;
      if (!isObject(entry)) {
        throw new BackupError(`That backup is damaged: ${where} is not a space (it is ${describeValue(entry)}). ${NOTHING_WRITTEN}`);
      }
      const id = typeof entry.id === "string" ? entry.id.trim() : "";
      if (!SPACE_ID.test(id)) {
        throw new BackupError(`That backup is damaged: ${where} has no usable id (it is ${describeValue(entry.id)}). ${NOTHING_WRITTEN}`);
      }
      if (seen.has(id)) {
        throw new BackupError(`That backup is damaged: it lists the space "${id}" twice, and reading it once would leave the other copy's notes out. ${NOTHING_WRITTEN}`);
      }
      seen.add(id);
      const name = typeof entry.name === "string" ? entry.name.trim() : "";
      const label = name ? `the space "${name.length > 40 ? `${name.slice(0, 40)}…` : name}"` : where;
      checkField(entry, "name", "text", where);
      checkField(entry, "created", "number", where);
      checkField(entry, "deletedAt", "number", where);
      if (!Array.isArray(entry.notes)) {
        throw new BackupError(`That backup is damaged: ${label} has ${describeValue(entry.notes)} where its notes should be. ${NOTHING_WRITTEN}`);
      }
      entry.notes.forEach((note, at) => checkNote(note, at, `note ${at + 1} in ${label}`));
      checkFolders(entry.folders);
    });
    const currentSpaceId = typeof raw.currentSpaceId === "string" && SPACE_ID.test(raw.currentSpaceId.trim()) ? raw.currentSpaceId.trim() : "";
    return {
      version: 5,
      versionInferred,
      notes: [],
      spaces: raw.spaces,
      folders: [],
      files,
      revisions,
      settings: raw.settings,
      currentSpaceId,
    };
  }

  listedNotes.forEach((note, index) => checkNote(note, index));
  return {
    version,
    versionInferred,
    notes: listedNotes,
    spaces: [],
    folders: checkFolders(raw.folders),
    files,
    revisions,
    settings: version >= 4 ? raw.settings : undefined,
    currentSpaceId: "",
  };
}

/** Every attachment id a set of notes points at. The same expression `lib/restore.ts` uses to decide which
 *  files a note needs, kept here so the two cannot disagree about what counts as a reference. */
export function attachmentRefs(notes: { content: string }[]): Set<string> {
  const refs = new Set<string>();
  for (const note of notes) {
    for (const match of note.content.matchAll(/attach:([A-Za-z0-9_-]+)/g)) refs.add(match[1]);
  }
  return refs;
}

/** The references a file lists no bytes for. A note whose picture is not in the file still imports - the
 *  device it came from already had that reference dangling - but the import says how many, so a missing
 *  picture is never something the person finds later by opening the note. */
export function missingAttachmentRefs(notes: { content: string }[], files: { id: string }[]): string[] {
  const carried = new Set(files.map((file) => file.id));
  return [...attachmentRefs(notes)].filter((id) => !carried.has(id));
}
