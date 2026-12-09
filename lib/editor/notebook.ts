/** The prototype's way in and out of the notebook.
 *
 *  The point of the prototype is that it edits the same stored string the hand-built editor edits, through
 *  the same write. So this reads the current space the way a start does (`openCurrentSpace`) and writes with
 *  `saveSpaceNotes`, the call the app's own autosave uses - no second storage path, no copy of the notebook
 *  in a component, nothing new on the device.
 */
import type { Note } from "@/lib/notes";
import { openCurrentSpace, saveSpaceNotes } from "@/lib/spaces";

export type ProtoNotebook = { spaceId: string; notes: Note[]; folders: string[] };

export type OpenResult = { status: "ready"; notebook: ProtoNotebook } | { status: "error"; error: string };

export async function openNotebook(): Promise<OpenResult> {
  const result = await openCurrentSpace();
  if (result.status === "ready") {
    return { status: "ready", notebook: { spaceId: result.space.id, notes: result.notes, folders: result.folders } };
  }
  if (result.status === "refused") return { status: "error", error: result.reason };
  return { status: "error", error: result.error };
}

export type SaveResult = { status: "saved"; conflicts: number } | { status: "error"; error: string };

/**
 * Writes one note's body. `notebook` is updated in place with what the device actually holds after the write,
 * because the write merges: another tab's notes can come in, and a conflicting edit is kept as a second note
 * rather than written over. A save that merged with conflicts is still a save, and the count is reported so
 * the surface can say so.
 */
export async function saveNoteBody(notebook: ProtoNotebook, noteId: string, content: string): Promise<SaveResult> {
  const notes = notebook.notes.map((note) => (note.id === noteId ? { ...note, content, updated: Date.now() } : note));
  try {
    const saved = await saveSpaceNotes(notebook.spaceId, { notes, folders: notebook.folders });
    notebook.notes = saved.notes;
    notebook.folders = saved.folders;
    return { status: "saved", conflicts: saved.conflicts.length };
  } catch (err) {
    return { status: "error", error: err instanceof Error ? err.message : String(err) };
  }
}
