import type { Note } from "./notes";
import type { Workspace } from "./store";

/** What the note looked like when the person asked the AI for something. */
export type AssistSeen = { updated: number; content: string };

export const seenOf = (note: Note): AssistSeen => ({ updated: note.updated, content: note.content });

/** Why an AI result must not be applied, or null when it may be.
 *
 *  AI text is an edit to a note, never a replacement of it, and the note is the only copy. So the note
 *  is compared with the state the person saw when they asked: if it changed in the meantime, in this tab
 *  or another one, the result is refused instead of written over text the person has not read. */
export function assistRefusal(note: Note, seen: AssistSeen): string | null {
  if (note.updated !== seen.updated || note.content !== seen.content) {
    return "This note changed while the AI was working, so nothing was applied. Ask again and it will use the text as it is now.";
  }
  return null;
}

/** The note's text with the AI result added at the top or the end. The rest of the note is untouched. */
export function withAssistText(content: string, text: string, where: "top" | "end"): string {
  return where === "top" ? text + content : content.replace(/\s+$/, "") + text;
}

/** The edit was refused because the note on the device is no longer the one the person was looking at. */
export class EditConflict extends Error {}

/** Applies an edit only if the stored note is still the revision the caller saw, inside the value that is
 *  about to be written rather than before an await.
 *
 *  Checking before the await is only the fast path and the wording the person sees: the note can change in
 *  the milliseconds while a version is being written, and the write is the only place that knows what it
 *  is about to overwrite. So the check lives here, inside the write. */
export function editIfUnchanged(
  ws: Workspace,
  id: string,
  seen: AssistSeen,
  change: (note: Note) => Note,
  now = Date.now(),
): Workspace {
  const at = ws.notes.findIndex((n) => n.id === id);
  if (at < 0) throw new EditConflict("This note is no longer here, so nothing was applied.");
  // The timestamp alone is not enough: two writes can land in the same millisecond, and then the guard
  // would pass while the text underneath is somebody else's. Comparing the text as well closes that at no
  // cost, and it is the same comparison assistRefusal already makes.
  if (ws.notes[at].updated !== seen.updated || ws.notes[at].content !== seen.content) {
    throw new EditConflict("This note changed while the AI was working, so nothing was applied. Ask again and it will use the text as it is now.");
  }
  const notes = ws.notes.slice();
  notes[at] = { ...change(ws.notes[at]), updated: now };
  return { ...ws, notes };
}
