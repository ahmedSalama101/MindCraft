import type { Note } from "./notes";
import { deleteDoc, readDoc, writeDoc } from "./store";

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

export async function readRevisions(noteId: string): Promise<Revision[]> {
  const log = await readDoc<RevisionLog>(keyFor(noteId));
  if (!log || !Array.isArray(log.revisions)) return [];
  return log.revisions.filter((r) => r && typeof r.at === "number" && typeof r.content === "string");
}

/** Records the note's current state before it is edited again. Failure is reported to the caller
 *  rather than swallowed: a note that cannot be versioned is a fact the save banner should show. */
export async function recordRevision(note: Note, at = Date.now()): Promise<Revision[]> {
  const existing = await readRevisions(note.id);
  const revisions = pushRevision(existing, snapshotOf(note, at));
  await writeDoc<RevisionLog>(keyFor(note.id), { schemaVersion: REVISION_SCHEMA_VERSION, noteId: note.id, revisions });
  return revisions;
}

export async function clearRevisions(noteId: string): Promise<void> {
  await deleteDoc(keyFor(noteId));
}

/** The note as it was at a recorded version, ready to be written back. Restoring a version is itself
 *  an edit, so the caller records the pre-restore state first. */
export function revisionToNote(note: Note, revision: Revision, at = Date.now()): Note {
  return { ...note, title: revision.title, content: revision.content, folder: revision.folder, updated: at };
}
