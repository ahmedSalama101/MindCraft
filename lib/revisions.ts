import type { Note } from "./notes";
import { deleteDoc, readDoc, updateDoc } from "./store";

/** Local version history, kept per note so one note's history never rewrites another's.
 *
 *  A snapshot is written when an editing session starts, not on every keystroke: typing a paragraph
 *  would otherwise produce a hundred near-identical versions and bury the one the person wants back.
 *  Retention is a documented cap of the newest MAX_REVISIONS versions per note; the oldest falls off
 *  first, so history costs a bounded amount of space on a phone.
 *
 *  Each record carries schemaVersion so a later document model (see the canonical-document ADR) can
 *  migrate the record instead of guessing. `content` is stored as an opaque string on purpose.
 */
export const MAX_REVISIONS = 20;
export const REVISION_SCHEMA_VERSION = 1;

export type Revision = { at: number; title: string; content: string; folder: string };
export type RevisionLog = { schemaVersion: number; noteId: string; revisions: Revision[] };

const keyFor = (noteId: string) => `revisions:${noteId}`;

export function snapshotOf(note: Note, at = Date.now()): Revision {
  return { at, title: note.title, content: note.content, folder: note.folder };
}

const same = (a: Revision, b: Revision) => a.title === b.title && a.content === b.content && a.folder === b.folder;

/** Newest last. An identical snapshot is not appended twice, so opening a note and closing it again
 *  does not fill the cap with copies. */
export function pushRevision(revisions: Revision[], snapshot: Revision, cap = MAX_REVISIONS): Revision[] {
  const last = revisions[revisions.length - 1];
  const next = last && same(last, snapshot) ? revisions.slice(0, -1) : revisions.slice();
  next.push(snapshot);
  return next.length > cap ? next.slice(next.length - cap) : next;
}

/** A stored record is only usable if every field is the right type. A version with a missing title or
 *  folder would otherwise be restored into the note as `undefined`, so those records are dropped here
 *  rather than half-applied later. */
export function isRevision(r: unknown): r is Revision {
  if (!r || typeof r !== "object") return false;
  const v = r as Record<string, unknown>;
  return typeof v.at === "number" && Number.isFinite(v.at) && typeof v.title === "string" && typeof v.content === "string" && typeof v.folder === "string";
}

export async function readRevisions(noteId: string): Promise<Revision[]> {
  const log = await readDoc<RevisionLog>(keyFor(noteId));
  if (!log || !Array.isArray(log.revisions)) return [];
  return log.revisions.filter(isRevision);
}

/** Validates the revision map that arrives in a backup file, so a hostile or damaged file cannot put
 *  anything else into storage. */
export function sanitizeRevisions(raw: unknown): Record<string, Revision[]> {
  const out: Record<string, Revision[]> = {};
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return out;
  for (const [noteId, list] of Object.entries(raw as Record<string, unknown>)) {
    if (!/^[a-z0-9]{4,32}$/i.test(noteId) || !Array.isArray(list)) continue;
    const kept = list
      .filter(isRevision)
      .slice(-MAX_REVISIONS)
      .map((r) => ({ at: r.at, title: r.title.slice(0, 200), content: r.content.slice(0, 2_000_000), folder: r.folder.slice(0, 200) }));
    if (kept.length) out[noteId] = kept;
  }
  return out;
}

/** Every note's history, for the backup file. */
export async function allRevisions(noteIds: string[]): Promise<Record<string, Revision[]>> {
  const out: Record<string, Revision[]> = {};
  for (const id of noteIds) {
    const list = await readRevisions(id);
    if (list.length) out[id] = list;
  }
  return out;
}

/** Merges a backup's history into the device without duplicating what is already there. Returns how
 *  many notes got history written. */
export async function importRevisions(map: Record<string, Revision[]>): Promise<number> {
  let written = 0;
  for (const [noteId, incoming] of Object.entries(map)) {
    // read and write in one transaction, so an import here cannot drop a version another tab recorded
    // in between
    let changed = false;
    await updateDoc<RevisionLog>(keyFor(noteId), (log) => {
      const existing = log && Array.isArray(log.revisions) ? log.revisions.filter(isRevision) : [];
      let merged = existing;
      for (const r of incoming) merged = pushRevision(merged, r);
      changed = merged.length !== existing.length;
      return { schemaVersion: REVISION_SCHEMA_VERSION, noteId, revisions: merged };
    });
    if (changed) written++;
  }
  return written;
}

/** Records the note's current state before it is edited again. Failure is reported to the caller
 *  rather than swallowed: a note that cannot be versioned is a fact the save banner should show. */
export async function recordRevision(note: Note, at = Date.now()): Promise<Revision[]> {
  // one transaction for the read and the write: two tabs recording at the same moment both land
  const log = await updateDoc<RevisionLog>(keyFor(note.id), (current) => {
    const existing = current && Array.isArray(current.revisions) ? current.revisions.filter(isRevision) : [];
    return { schemaVersion: REVISION_SCHEMA_VERSION, noteId: note.id, revisions: pushRevision(existing, snapshotOf(note, at)) };
  });
  return log.revisions;
}

export async function clearRevisions(noteId: string): Promise<void> {
  await deleteDoc(keyFor(noteId));
}

/** The note as it was at a recorded version, ready to be written back. Restoring a version is itself
 *  an edit, so the caller records the pre-restore state first. */
export function revisionToNote(note: Note, revision: Revision, at = Date.now()): Note {
  return { ...note, title: revision.title, content: revision.content, folder: revision.folder, updated: at };
}
