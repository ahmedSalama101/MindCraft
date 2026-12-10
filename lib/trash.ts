import { type Note, norm, uniqueTitle } from "./notes";

/** Deleting a note must never destroy it. A delete only stamps `deletedAt`, so the row, its content,
 *  its folder and everything derived from the text (tags, links, backlinks) survive untouched and the
 *  note can come back exactly as it was. Only emptying the trash removes rows, and that is a separate,
 *  deliberate act behind two confirmations in the UI. */
export function softDelete(notes: Note[], id: string, at = Date.now()): Note[] {
  return notes.map((n) => (n.id === id ? { ...n, deletedAt: at, updated: at } : n));
}

/** Brings a trashed note back. The folder is kept, so it returns to the tree where the person left it.
 *
 *  Titles are how wiki links resolve, so two live notes may never share one: if another live note took
 *  the title while this one was in the trash, the restored note is renamed (and its heading updated to
 *  match) instead of creating an ambiguity that would quietly point every [[link]] at the wrong note. */
export function restoreNote(notes: Note[], id: string): { notes: Note[]; title: string; renamed: boolean } {
  const target = notes.find((n) => n.id === id);
  if (!target || target.deletedAt === undefined) {
    return { notes, title: target?.title ?? "", renamed: false };
  }
  const others = notes.filter((n) => n.id !== id && n.deletedAt === undefined);
  const taken = others.some((n) => norm(n.title) === norm(target.title));
  const title = taken ? uniqueTitle(others, target.title) : target.title;
  const content = taken ? renameHeading(target.content, target.title, title) : target.content;
  const { deletedAt: _gone, ...kept } = target;
  return {
    // `updated` stays as it was: coming back from the trash is not an edit. Stamping the restore time
    // made a note jump to the top of an updated-ordered list, which reads as an edit nobody made - and it
    // is the same for a person restoring from the Trash and for an undo of the move to it.
    notes: notes.map((n) => (n.id === id ? { ...kept, title, content } : n)),
    title,
    renamed: taken,
  };
}

/** The first `# heading` mirrors the title; the rename path keeps them in step, so restore does too. */
function renameHeading(content: string, from: string, to: string): string {
  const old = norm(from);
  return content.replace(/^#\s+(.+)$/m, (m, h: string) => (norm(h.trim()) === old ? "# " + to : m));
}

/** Empties the trash. The only function in the app that removes note rows. */
export function emptyTrash(notes: Note[]): Note[] {
  return notes.filter((n) => n.deletedAt === undefined);
}

/** The two questions that guard emptying the trash, kept here so the flow itself is testable: both must
 *  be answered yes, and a single yes removes nothing. */
export async function confirmEmptyTrash(
  count: number,
  ask: (question: string) => boolean | Promise<boolean>,
): Promise<boolean> {
  if (count <= 0) return false;
  const first = `Delete ${count} note${count === 1 ? "" : "s"} permanently? Their content and their version history cannot be recovered.`;
  if (!(await ask(first))) return false;
  return await ask("This cannot be undone. Empty the trash now?");
}

export const isTrashed = (n: Note) => n.deletedAt !== undefined;

/** Empties the trash in the only order that cannot lose history it should keep: the note rows are
 *  written and committed first, then each note's version log. If the write fails, nothing is deleted and
 *  no history is touched. If one log fails to delete, the note is still gone and the caller hears about
 *  the log instead of the failure being dropped. */
export async function emptyTrashWithHistory(
  notes: Note[],
  write: (remaining: Note[]) => Promise<void>,
  clearHistory: (id: string) => Promise<void>,
): Promise<{ ok: boolean; removed: number; historyFailures: number; error?: unknown }> {
  const ids = notes.filter(isTrashed).map((n) => n.id);
  if (!ids.length) return { ok: true, removed: 0, historyFailures: 0 };
  try {
    await write(emptyTrash(notes));
  } catch (error) {
    return { ok: false, removed: 0, historyFailures: 0, error };
  }
  let historyFailures = 0;
  for (const id of ids) {
    try {
      await clearHistory(id);
    } catch {
      historyFailures++;
    }
  }
  return { ok: true, removed: ids.length, historyFailures };
}
