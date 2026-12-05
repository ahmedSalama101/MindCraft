import type { Note } from "./notes";

/** Deleting a note must never destroy it. A delete only stamps `deletedAt`, so the row, its content,
 *  its folder and everything derived from the text (tags, links, backlinks) survive untouched and the
 *  note can come back exactly as it was. Only emptying the trash removes rows, and that is a separate,
 *  deliberate act behind two confirmations in the UI. */
export function softDelete(notes: Note[], id: string, at = Date.now()): Note[] {
  return notes.map((n) => (n.id === id ? { ...n, deletedAt: at, updated: at } : n));
}

/** Brings a trashed note back in place. The folder is kept as it was, so a restored note returns to
 *  the tree where the person left it rather than to the root. */
export function restore(notes: Note[], id: string, at = Date.now()): Note[] {
  return notes.map((n) => {
    if (n.id !== id || n.deletedAt === undefined) return n;
    const { deletedAt: _gone, ...kept } = n;
    return { ...kept, updated: at };
  });
}

/** Permanent, and only ever called from the trash screen after the person confirmed it. */
export function purge(notes: Note[], id: string): Note[] {
  return notes.filter((n) => n.id !== id || n.deletedAt === undefined);
}

/** Empties the trash in one step. Nothing else in the app calls this. */
export function emptyTrash(notes: Note[]): Note[] {
  return notes.filter((n) => n.deletedAt === undefined);
}

export const isTrashed = (n: Note) => n.deletedAt !== undefined;
