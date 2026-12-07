/** Rescue: the way out of a device that will not open.
 *
 *  Two states can stop the app dead, and both are the app's own doing. A device can hold two different
 *  copies of the notebook (a notebook an older build wrote beside the one in a space), and the start refuses
 *  rather than picking one, which is right and leaves no way in. A device can hold a space index that does
 *  not validate, and the start refuses that too. Both are honest refusals and both are dead ends, and the
 *  person on the other side has one notebook on one device.
 *
 *  So this module is deliberately small and deliberately outside the normal path: it reads what is on the
 *  device, exports any copy without opening it, lets a person say which copy to continue with, and rebuilds
 *  a damaged index from the records that are actually here.
 *
 *  Three rules hold in every function in this file. Nothing is deleted, ever: a copy that loses is written
 *  under `archive:<stamp>:<key>` before anything else happens, byte for byte. Nothing is merged silently: a
 *  rebuild gives every real notebook its own space rather than choosing. And every function is callable
 *  while the app is refusing to start, which is the only state it exists for.
 */
import { DOCS, SPACES_KEY, WORKSPACE_KEY, describeStorageError, docKeys, putRecords, readDoc, writeDoc, workspaceKey } from "./store";
import type { Workspace } from "./store";
import { type Note, sanitizeFolders, sanitizeNotesWithReport } from "./notes";
import { DEFAULT_SPACE_NAME, RECOVERED_SPACE_NAME, SPACES_SCHEMA_VERSION, type Space, liveSpaces, newSpaceId, readSpaces, rememberSpace, sameNotebook, validateSpaces, writeMirror, writeSpaces } from "./spaces";
import { buildBackup } from "./backup";
import { listFiles } from "./attachments";

export type RescueCopyKind = "space" | "legacy";

/** One notebook that is on the device, whether or not the app can open it. `sample` is the first two
 *  titles, because a count does not let a person recognise their own notes and two titles do. */
export type RescueCopy = {
  id: string;
  kind: RescueCopyKind;
  key: string;
  name: string;
  notes: number;
  /** The newest note time in the copy, or 0 for an empty one. What "which one is newer" is answered with. */
  lastModified: number;
  sample: string[];
  attachments: { referenced: number; missing: number };
};

export type RescueSurvey = {
  status: "ok";
  copies: RescueCopy[];
  /** Copies kept under an archive key, newest first. Listed by the survey rather than by the choice that
   *  made them, because a reload clears whatever the screen remembered and the archive outlives it. */
  archived: RescueArchived[];
  index: { status: "ok" | "absent" | "invalid"; problems: string[] };
  /** True when a start would refuse because two copies disagree. */
  conflict: boolean;
  /** Every attachment on the device, which is what a JSON export carries. */
  attachments: { count: number; bytes: number };
};

export type RescueFailure = { status: "failed"; error: string };
export type RescueRefusal = { status: "refused"; reason: string };

export type RescueExportResult =
  | { status: "exported"; copy: RescueCopy; filename: string; text: string; notes: number }
  | RescueRefusal
  | RescueFailure;

export type RescueChooseResult = { status: "chosen"; spaceId: string; archived: RescueArchived[] } | RescueRefusal | RescueFailure;

export type RescueRebuildResult = { status: "rebuilt"; spaces: Space[]; archived: RescueArchived[] } | RescueRefusal | RescueFailure;

const ATTACH_RE = /attach:([A-Za-z0-9_-]+)/g;
const LEGACY_NAME = "The notebook from before spaces";
const DAMAGED_INDEX_NAME = "The list of notebooks (as it was)";

/** One copy kept under an archive key. `id` is the store key, so it can be handed straight back to
 *  `rescueExport` later: the archive is a real record, not a label, and a person can export it after a
 *  reload the same way they export a live notebook. */
export type RescueArchived = {
  id: string;
  name: string;
  notes: number;
  lastModified: number;
  archivedAt: number;
  sample: string[];
};

const ARCHIVE_PREFIX = "archive:";
const stamp = () => String(Date.now());

/** `archive:<epoch ms>:<the key it came from>`. The time is in the key so a survey can date an archive
 *  without another record, and the inner key says what was archived. */
function parseArchiveKey(key: string): { archivedAt: number; inner: string } | null {
  if (!key.startsWith(ARCHIVE_PREFIX)) return null;
  const rest = key.slice(ARCHIVE_PREFIX.length);
  const at = rest.indexOf(":");
  if (at < 0) return null;
  const ms = Number(rest.slice(0, at));
  if (!Number.isFinite(ms) || ms <= 0) return null;
  return { archivedAt: ms, inner: rest.slice(at + 1) };
}

/** Writes a record under an archive key and returns the entry a screen can show. The record itself is
 *  written by the caller; this only picks the key, which is unique even for two archives in one
 *  millisecond of the same record. */
async function archive(key: string, at: string): Promise<string> {
  let candidate = `${ARCHIVE_PREFIX}${at}:${key}`;
  let n = 2;
  while ((await readDoc(candidate)) !== null) candidate = `${ARCHIVE_PREFIX}${at}-${n++}:${key}`;
  return candidate;
}

function archivedName(inner: string, names: Map<string, string>): string {
  if (inner === WORKSPACE_KEY) return LEGACY_NAME;
  if (inner === SPACES_KEY) return DAMAGED_INDEX_NAME;
  if (inner.startsWith("workspace:")) return names.get(inner.slice("workspace:".length)) ?? RECOVERED_SPACE_NAME;
  return inner;
}

/** A record as a notebook, repaired the way a load repairs one: every note kept, what cannot be read
 *  counted rather than dropped. A rescue that silently loses a note is worse than the refusal it is
 *  rescuing from. */
async function readRecord(key: string): Promise<{ notes: Note[]; folders: string[] } | null> {
  const raw = await readDoc<{ notes?: unknown; folders?: unknown }>(key);
  if (raw === null) return null;
  const { notes } = sanitizeNotesWithReport(raw.notes, { repairBrokenRecords: true });
  return { notes, folders: sanitizeFolders(raw.folders) };
}

async function storedFiles(): Promise<{ ids: Set<string>; count: number; bytes: number }> {
  try {
    const files = await listFiles();
    return { ids: new Set(files.map((file) => file.id)), count: files.length, bytes: files.reduce((sum, file) => sum + file.size, 0) };
  } catch {
    // The attachment store failing must not stop a rescue of the notes.
    return { ids: new Set(), count: 0, bytes: 0 };
  }
}

function attachmentsIn(notes: Note[], stored: Set<string>): { referenced: number; missing: number } {
  const ids = new Set<string>();
  for (const note of notes) for (const match of note.content.matchAll(ATTACH_RE)) ids.add(match[1]);
  let missing = 0;
  for (const id of ids) if (!stored.has(id)) missing += 1;
  return { referenced: ids.size, missing };
}

function copyOf(id: string, kind: RescueCopyKind, key: string, name: string, doc: { notes: Note[]; folders: string[] }, stored: Set<string>): RescueCopy {
  const times = doc.notes.map((note) => Math.max(note.updated, note.created)).filter((time) => Number.isFinite(time));
  return {
    id,
    kind,
    key,
    name,
    notes: doc.notes.length,
    lastModified: times.length > 0 ? Math.max(...times) : 0,
    sample: doc.notes.slice(0, 2).map((note) => note.title),
    attachments: attachmentsIn(doc.notes, stored),
  };
}

/** What is on this device, and what is wrong with it. Works while the app is refusing to start, which is
 *  the state it exists for: the start's own refusal is what a person is looking at when they need this. */
export async function rescueSurvey(): Promise<RescueSurvey | RescueFailure> {
  try {
    const index = await readSpaces();
    const names = new Map<string, string>();
    if (index.status === "ok") for (const space of index.index.spaces) names.set(space.id, space.name);
    const files = await storedFiles();
    const copies: RescueCopy[] = [];
    const docs = new Map<string, { notes: Note[]; folders: string[] }>();

    for (const key of await docKeys()) {
      if (!key.startsWith("workspace:")) continue;
      const id = key.slice("workspace:".length);
      if (!id) continue;
      const doc = await readRecord(key);
      if (doc === null) continue;
      docs.set(id, doc);
      copies.push(copyOf(id, "space", key, names.get(id) ?? RECOVERED_SPACE_NAME, doc, files.ids));
    }

    const legacyRaw = await readDoc<Workspace & { mirror?: true }>(WORKSPACE_KEY);
    let legacyDoc: { notes: Note[]; folders: string[] } | null = null;
    if (legacyRaw !== null && legacyRaw.mirror !== true) {
      // A marked record is the mirror this build keeps in step, not a copy of anything, so it is not listed.
      legacyDoc = await readRecord(WORKSPACE_KEY);
      if (legacyDoc !== null) copies.push(copyOf("legacy", "legacy", WORKSPACE_KEY, LEGACY_NAME, legacyDoc, files.ids));
    }

    let conflict = false;
    if (index.status === "ok" && legacyDoc !== null) {
      const target = liveSpaces(index.index.spaces)[0];
      const targetDoc = target ? docs.get(target.id) : undefined;
      // The same test the start makes: an unmarked record that disagrees with the first space stops it.
      conflict = targetDoc !== undefined && !sameNotebook(targetDoc, legacyDoc);
    }

    const archived: RescueArchived[] = [];
    for (const key of await docKeys()) {
      const parsed = parseArchiveKey(key);
      if (parsed === null) continue;
      const inner = parsed.inner;
      // Only a notebook can be exported, so only a notebook is listed. The damaged index record is
      // archived too and stays on the device; it is not a copy of anybody's notes.
      if (inner !== WORKSPACE_KEY && !inner.startsWith("workspace:")) continue;
      const doc = await readRecord(key);
      if (doc === null) continue;
      const copy = copyOf(key, "space", key, archivedName(inner, names), doc, files.ids);
      archived.push({ id: key, name: copy.name, notes: copy.notes, lastModified: copy.lastModified, archivedAt: parsed.archivedAt, sample: copy.sample });
    }
    archived.sort((a, b) => b.archivedAt - a.archivedAt);

    return {
      status: "ok",
      copies,
      archived,
      index: index.status === "ok" ? { status: "ok", problems: [] } : index.status === "absent" ? { status: "absent", problems: [] } : { status: "invalid", problems: index.problems },
      conflict,
      attachments: { count: files.count, bytes: files.bytes },
    };
  } catch (err) {
    return { status: "failed", error: describeStorageError(err) };
  }
}

const filenameFor = (copy: RescueCopy, ext: "json" | "md") => {
  const safe = copy.name.replace(/[^\p{L}\p{N} _-]/gu, "").trim().slice(0, 40) || "notebook";
  return `mindcraft-rescue-${safe}-${stamp()}.${ext}`;
};

/** The notes of a copy as one Markdown document. An attachment is not in this file, so it is named where it
 *  was instead of disappearing: the person reading the file has to know something is missing from it. */
function markdownOf(copy: RescueCopy, doc: { notes: Note[]; folders: string[] }): string {
  const lines: string[] = [
    `# ${copy.name}`,
    "",
    `Exported from MindCraft on ${new Date().toISOString()}. ${doc.notes.length} note${doc.notes.length === 1 ? "" : "s"}.`,
    copy.attachments.referenced > 0
      ? `This file holds text only. ${copy.attachments.referenced} attachment${copy.attachments.referenced === 1 ? " is" : "s are"} referenced by these notes and ${copy.attachments.missing > 0 ? `${copy.attachments.missing} of them ${copy.attachments.missing === 1 ? "is" : "are"} missing from this device; the rest are` : "they are"} in the JSON export.`
      : "This file holds text only; these notes have no attachments.",
    "",
    "---",
    "",
  ];
  for (const note of doc.notes) {
    const refs = Array.from(new Set(Array.from(note.content.matchAll(ATTACH_RE), (match) => match[1])));
    lines.push(`## ${note.title}`, "", note.content.trimEnd(), "");
    if (refs.length > 0) {
      lines.push(`> ${refs.length} attachment${refs.length === 1 ? "" : "s"} referenced here ${refs.length === 1 ? "is" : "are"} not in this Markdown file: ${refs.map((id) => `attach:${id}`).join(", ")}. ${copy.attachments.missing > 0 ? "Any of them missing from the device is gone; the rest are in the JSON export." : "They are in the JSON export."}`, "");
    }
    lines.push("---", "");
  }
  return lines.join("\n");
}

/** One copy as a file. `json` is a complete format 4 backup, so the file imports through the ordinary
 *  import screen with its notes, folders and every attachment on the device; `markdown` is one document for
 *  reading, with every attachment named where it stood. */
export async function rescueExport(id: string, format: "json" | "markdown"): Promise<RescueExportResult> {
  try {
    const survey = await rescueSurvey();
    if (survey.status !== "ok") return survey;
    // An archived copy is a real record under its own key, so it exports exactly like a live one.
    const archivedEntry = survey.archived.find((candidate) => candidate.id === id);
    if (archivedEntry) {
      const doc = await readRecord(archivedEntry.id);
      if (doc === null) return { status: "refused", reason: "That archived copy could not be read." };
      const copy: RescueCopy = { id: archivedEntry.id, kind: "legacy", key: archivedEntry.id, name: archivedEntry.name, notes: archivedEntry.notes, lastModified: archivedEntry.lastModified, sample: archivedEntry.sample, attachments: attachmentsIn(doc.notes, (await storedFiles()).ids) };
      if (format === "json") {
        const { blob } = await buildBackup(doc.notes, doc.folders);
        return { status: "exported", copy, filename: filenameFor(copy, "json"), text: await blob.text(), notes: doc.notes.length };
      }
      return { status: "exported", copy, filename: filenameFor(copy, "md"), text: markdownOf(copy, doc), notes: doc.notes.length };
    }
    const copy = survey.copies.find((candidate) => candidate.id === id);
    if (!copy) return { status: "refused", reason: "That notebook is not on this device any more." };
    const doc = await readRecord(copy.key);
    if (doc === null) return { status: "refused", reason: "That notebook could not be read, so there is nothing to export from it." };

    if (format === "json") {
      const { blob } = await buildBackup(doc.notes, doc.folders);
      return { status: "exported", copy, filename: filenameFor(copy, "json"), text: await blob.text(), notes: doc.notes.length };
    }
    return { status: "exported", copy, filename: filenameFor(copy, "md"), text: markdownOf(copy, doc), notes: doc.notes.length };
  } catch (err) {
    return { status: "failed", error: describeStorageError(err) };
  }
}

/** Continue with one copy. Every other copy is archived under `archive:<stamp>:<key>` before a single write
 *  lands, so nothing depends on an export having succeeded and nothing is lost if it did not: the choice
 *  works on a device where reading the other copy fails, because the archive is a copy of the raw record.
 *  After it, the old record is a marked mirror and the start no longer refuses. */
export async function rescueChoose(id: string): Promise<RescueChooseResult> {
  try {
    const index = await readSpaces();
    if (index.status === "invalid") return { status: "refused", reason: "The list of notebooks is damaged, so there is nothing to choose between yet. Rebuild the list first, then choose." };
    if (index.status === "absent") return { status: "refused", reason: "This device has no list of notebooks to choose from." };
    const survey = await rescueSurvey();
    if (survey.status !== "ok") return survey;
    const chosen = survey.copies.find((candidate) => candidate.id === id);
    if (!chosen) return { status: "refused", reason: "That notebook is not on this device any more." };
    const doc = await readRecord(chosen.key);
    if (doc === null) return { status: "refused", reason: "That notebook could not be read, so it cannot be the one to continue with." };

    const target = liveSpaces(index.index.spaces)[0];
    if (!target) return { status: "refused", reason: "This device has no notebook to continue with." };

    // Archive first, and archive the raw records rather than the repaired ones: a rescue copy has to be
    // exactly what was on the device.
    const at = stamp();
    const archived: RescueArchived[] = [];
    for (const other of survey.copies) {
      if (other.key === chosen.key) continue;
      const raw = await readDoc<unknown>(other.key);
      if (raw === null) continue;
      const key = await archive(other.key, at);
      await writeDoc(key, raw);
      archived.push({ id: key, name: other.name, notes: other.notes, lastModified: other.lastModified, archivedAt: Number(at), sample: other.sample });
    }

    // The chosen copy becomes the notebook that opens.
    if (chosen.kind === "legacy") await putRecords([{ store: DOCS, key: workspaceKey(target.id), value: doc, bumpRev: true }]);
    const spaceId = chosen.kind === "legacy" ? target.id : chosen.id;
    await writeMirror(doc.notes, doc.folders);
    // The pointer, set last so a rescue that stops halfway still leaves the chosen notebook readable.
    await rememberSpace(spaceId);

    return { status: "chosen", spaceId, archived };
  } catch (err) {
    return { status: "failed", error: describeStorageError(err) };
  }
}

/** Names and dates the damaged index still carries, so a rebuilt list is not all "Recovered". Read from the
 *  raw record without trusting it: anything that is not a usable value is dropped. */
function harvest(raw: unknown): Map<string, { name?: string; created?: number; deletedAt?: number }> {
  const out = new Map<string, { name?: string; created?: number; deletedAt?: number }>();
  if (!raw || typeof raw !== "object") return out;
  const list = (raw as { spaces?: unknown }).spaces;
  if (!Array.isArray(list)) return out;
  for (const entry of list) {
    if (!entry || typeof entry !== "object") continue;
    const row = entry as { id?: unknown; name?: unknown; created?: unknown; deletedAt?: unknown };
    if (typeof row.id !== "string" || !row.id) continue;
    out.set(row.id, {
      ...(typeof row.name === "string" && row.name.trim() ? { name: row.name.trim() } : {}),
      ...(typeof row.created === "number" && Number.isFinite(row.created) ? { created: row.created } : {}),
      ...(typeof row.deletedAt === "number" && Number.isFinite(row.deletedAt) ? { deletedAt: row.deletedAt } : {}),
    });
  }
  return out;
}

/** Rebuilds a damaged index from the records that are actually on the device. Every readable notebook gets
 *  its own space, including the record from before spaces when it is not a copy of one of them, so nothing
 *  is merged and nothing has to be chosen. The damaged record is archived first. */
export async function rescueRebuildIndex(): Promise<RescueRebuildResult> {
  try {
    const raw = await readDoc<unknown>(SPACES_KEY);
    const at = stamp();
    const archived: RescueArchived[] = [];
    const archiveRecord = async (key: string, value: unknown, name: string, doc: { notes: Note[] } | null) => {
      const archivedKey = await archive(key, at);
      await writeDoc(archivedKey, value);
      const times = doc?.notes.map((note) => Math.max(note.updated, note.created)).filter((time) => Number.isFinite(time)) ?? [];
      archived.push({
        id: archivedKey,
        name,
        notes: doc?.notes.length ?? 0,
        lastModified: times.length > 0 ? Math.max(...times) : 0,
        archivedAt: Number(at),
        sample: (doc?.notes ?? []).slice(0, 2).map((note) => note.title),
      });
    };
    if (raw !== null) await archiveRecord(SPACES_KEY, raw, DAMAGED_INDEX_NAME, null);
    const known = harvest(raw);
    const spaces: Space[] = [];
    const docs = new Map<string, { notes: Note[]; folders: string[] }>();
    const now = Date.now();
    const earliest = (notes: Note[]) => (notes.length > 0 ? Math.min(...notes.map((note) => note.created)) : now);

    for (const key of await docKeys()) {
      if (!key.startsWith("workspace:")) continue;
      const id = key.slice("workspace:".length);
      if (!id) continue;
      const doc = await readRecord(key);
      if (doc === null) continue;
      docs.set(id, doc);
      const remembered = known.get(id);
      spaces.push({
        id,
        name: remembered?.name ?? RECOVERED_SPACE_NAME,
        created: remembered?.created ?? earliest(doc.notes),
        ...(remembered?.deletedAt !== undefined ? { deletedAt: remembered.deletedAt } : {}),
      });
    }

    const legacyRaw = await readDoc<Workspace & { mirror?: true }>(WORKSPACE_KEY);
    if (legacyRaw !== null && legacyRaw.mirror !== true) {
      const doc = await readRecord(WORKSPACE_KEY);
      const duplicate = doc !== null && Array.from(docs.values()).some((other) => sameNotebook(other, doc));
      if (doc !== null && !duplicate) {
        const id = newSpaceId();
        await putRecords([{ store: DOCS, key: workspaceKey(id), value: doc, bumpRev: true }]);
        docs.set(id, doc);
        spaces.push({ id, name: LEGACY_NAME, created: earliest(doc.notes) });
      }
      // The raw record is archived before the key is reused as the mirror, so the bytes an older build wrote
      // are still on the device even after the key changes meaning.
      await archiveRecord(WORKSPACE_KEY, legacyRaw, LEGACY_NAME, doc);
    }

    if (spaces.length === 0) spaces.push({ id: newSpaceId(), name: DEFAULT_SPACE_NAME, created: now });

    await writeSpaces({ spaces, schemaVersion: SPACES_SCHEMA_VERSION });
    const first = liveSpaces(spaces)[0];
    const firstDoc = first ? docs.get(first.id) ?? (await readRecord(workspaceKey(first.id))) : null;
    if (firstDoc) await writeMirror(firstDoc.notes, firstDoc.folders);

    return { status: "rebuilt", spaces, archived };
  } catch (err) {
    return { status: "failed", error: describeStorageError(err) };
  }
}

/** Whether the index on this device is one this build can read. A one-line answer for a screen that has to
 *  decide between "your notebooks are fine" and "one of them is damaged". */
export async function rescueIndexState(): Promise<{ status: "ok" | "absent" | "invalid"; problems: string[] }> {
  const record = await readSpaces();
  if (record.status === "ok") return { status: "ok", problems: [] };
  if (record.status === "absent") return { status: "absent", problems: [] };
  const validated = validateSpaces(await readDoc<unknown>(SPACES_KEY));
  return { status: "invalid", problems: validated.problems.length > 0 ? validated.problems : record.problems };
}
