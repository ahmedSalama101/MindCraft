/** Notes are stored one row per note, not as one workspace snapshot.
 *
 *  The snapshot was the cross-tab data-loss bug: every save wrote the whole workspace from that tab's
 *  in-memory copy, so a second tab that was open before a note existed erased it on its next save, with
 *  no error and nothing to notice until the note was missing. A per-note row means a save can only touch
 *  the note it is saving, and a revision check on that row means a tab holding an old copy is refused
 *  instead of overwriting a newer one.
 *
 *  The folders list stays one row: it is a short list, and two tabs adding a folder at the same time is
 *  not the same kind of loss as two tabs editing notes.
 */
import type { Note } from "./notes";
import {
  deleteIfRevision,
  docKeys,
  readDoc,
  readRevisioned,
  writeDoc,
  writeRevisioned,
  type Revisioned,
} from "./store";

const NOTE_PREFIX = "note:";
const FOLDERS_KEY = "folders";
/** The old whole-workspace document, read once and then removed. */
const LEGACY_WORKSPACE_KEY = "workspace";

export const noteKey = (id: string) => NOTE_PREFIX + id;

export type LoadedWorkspace = {
  notes: Note[];
  folders: string[];
  /** The revision each note row was at when it was loaded. A write names the revision it is replacing. */
  revs: Record<string, number>;
};

/** Marks that the old snapshot has been split. The snapshot itself is kept, see below. */
const MIGRATION_KEY = "migration:snapshot-to-rows";

export type MigrationMarker = { at: number; ids: string[] };

/** Splits the old snapshot into per-note rows, once, and keeps the snapshot.
 *
 *  Order matters here, because this is the one place a bug can lose everything a person has:
 *    1. write one row per note, each in its own transaction,
 *    2. read every row back and confirm each note is present,
 *    3. only then write the marker that says the split is done.
 *  A tab that dies between any two steps leaves no marker, so the next load runs the split again, and every
 *  step is idempotent because a note already on the device wins over the snapshot.
 *
 *  The old document is deliberately NOT removed in this release. This is an offline-first app with a
 *  service worker, so a person can be running an old cached shell against the new storage: that shell reads
 *  the old document, and if it were gone it would see an empty notebook and write a fresh one over the real
 *  notes. Keeping it means an old shell still opens the notes as they were when the split happened. The
 *  marker is what stops a note deleted since then from being imported back.
 *
 *  The service-worker cache version is bumped in the same change, so the update is forced and the frozen
 *  document is a fallback rather than a second source of truth. It can be dropped a release later. */
export async function migrateSnapshotToRows(): Promise<MigrationMarker | null> {
  const done = await readRevisioned<MigrationMarker>(MIGRATION_KEY);
  if (done) return null;
  const legacy = await readDoc<{ notes?: Note[]; folders?: string[] }>(LEGACY_WORKSPACE_KEY);
  if (!legacy) return null;
  const notes = (Array.isArray(legacy.notes) ? legacy.notes : []).filter((n) => n && typeof n.id === "string");
  for (const note of notes) {
    const existing = await readRevisioned<Note>(noteKey(note.id));
    if (existing) continue;
    await writeRevisioned(noteKey(note.id), note, null);
  }
  if (Array.isArray(legacy.folders) && !(await readRevisioned<string[]>(FOLDERS_KEY))) {
    await writeRevisioned(FOLDERS_KEY, legacy.folders, null);
  }
  // read every note back before anything says the split is finished
  for (const note of notes) {
    const row = await readRevisioned<Note>(noteKey(note.id));
    if (!row || row.value.id !== note.id) throw new Error("The notebook could not be moved to the new storage, so nothing was changed.");
  }
  const marker: MigrationMarker = { at: Date.now(), ids: notes.map((n) => n.id) };
  await writeRevisioned(MIGRATION_KEY, marker, null);
  return marker;
}

export async function loadWorkspace(): Promise<LoadedWorkspace> {
  await migrateSnapshotToRows();
  const keys = (await docKeys()).filter((k) => k.startsWith(NOTE_PREFIX));
  const notes: Note[] = [];
  const revs: Record<string, number> = {};
  for (const key of keys) {
    const row = await readRevisioned<Note>(key);
    if (!row || !row.value) continue;
    notes.push(row.value);
    revs[row.value.id] = row.rev;
  }
  const folders = (await readRevisioned<string[]>(FOLDERS_KEY))?.value ?? [];
  notes.sort((a, b) => a.created - b.created || a.id.localeCompare(b.id));
  return { notes, folders, revs };
}

/** Saves one note, refusing if the row is no longer the revision this tab loaded. */
export async function saveNote(note: Note, expectedRev: number | null): Promise<number> {
  const written = await writeRevisioned(noteKey(note.id), note, expectedRev);
  announce({ type: "note", id: note.id, rev: written.rev });
  return written.rev;
}

/** Removes one note row, refusing if the row is no longer the revision this tab loaded. */
export async function removeNoteRow(id: string, expectedRev: number): Promise<void> {
  await deleteIfRevision(noteKey(id), expectedRev);
  announce({ type: "removed", id });
}

export async function saveFolders(folders: string[], expectedRev: number | null): Promise<number> {
  const written = await writeRevisioned(FOLDERS_KEY, folders, expectedRev);
  announce({ type: "folders", rev: written.rev });
  return written.rev;
}

export async function readNoteRow(id: string): Promise<Revisioned<Note> | null> {
  return readRevisioned<Note>(noteKey(id));
}

export async function readFoldersRow(): Promise<Revisioned<string[]> | null> {
  return readRevisioned<string[]>(FOLDERS_KEY);
}

/** What one tab tells the others it did. The message never carries the note itself: a tab that hears it
 *  reads the row from the device, so the device stays the only source of truth and a dropped message can
 *  only delay a refresh, never invent a note. */
export type WorkspaceChange =
  | { type: "note"; id: string; rev: number }
  | { type: "removed"; id: string }
  | { type: "folders"; rev: number };

const CHANNEL = "mindcraft-workspace";
const PING_KEY = "mindcraft:workspace-change";

type Channel = { postMessage: (v: unknown) => void; close: () => void; onmessage: ((e: { data: unknown }) => void) | null };

const channel = (): Channel | null => {
  const C = (globalThis as { BroadcastChannel?: new (name: string) => Channel }).BroadcastChannel;
  if (!C) return null;
  try { return new C(CHANNEL); } catch { return null; }
};

/** Tells the other tabs what changed. Falls back to a localStorage ping, whose `storage` event is what
 *  reaches the other tabs where BroadcastChannel is missing. */
export function announce(change: WorkspaceChange): void {
  const ch = channel();
  if (ch) { try { ch.postMessage(change); } finally { ch.close(); } return; }
  try { localStorage.setItem(PING_KEY, JSON.stringify({ ...change, at: Date.now() })); } catch { /* storage may be blocked; the tab still has its own state */ }
}

/** Listens for changes from other tabs. Returns a function that stops listening. */
export function watchChanges(onChange: (change: WorkspaceChange) => void): () => void {
  const ch = channel();
  if (ch) {
    ch.onmessage = (e) => {
      const data = e.data as WorkspaceChange | null;
      if (data && typeof data === "object" && "type" in data) onChange(data);
    };
    return () => { ch.onmessage = null; ch.close(); };
  }
  const onStorage = (e: StorageEvent) => {
    if (e.key !== PING_KEY || !e.newValue) return;
    try {
      const data = JSON.parse(e.newValue) as WorkspaceChange;
      if (data && typeof data === "object" && "type" in data) onChange(data);
    } catch { /* a ping that cannot be read is not a change */ }
  };
  window.addEventListener("storage", onStorage);
  return () => window.removeEventListener("storage", onStorage);
}
