/** What one tab does when another tab changes the notebook.
 *
 *  A tab that hears a change reads the row from the device and applies it here. Nothing in this file
 *  decides what to write; it keeps this tab's copy from drifting from the device, and it names the one case
 *  that must not be papered over: the note this tab is editing was changed somewhere else, so the next
 *  keystroke would overwrite text nobody here has seen. The refusal at the write is what makes that safe;
 *  this only lets the person be told.
 */
import type { Note } from "./notes";

/** Applies a note that changed in another tab: it replaces the copy here, or is added when it is new. */
export function applyRemoteNote(notes: Note[], incoming: Note): Note[] {
  if (!notes.some((n) => n.id === incoming.id)) return [...notes, incoming];
  return notes.map((n) => (n.id === incoming.id ? incoming : n));
}

/** Applies a removal that happened in another tab. */
export function applyRemoteRemoval(notes: Note[], id: string): Note[] {
  return notes.filter((n) => n.id !== id);
}

/** Whether the note this tab is editing was moved on by another tab since this tab last read it.
 *
 *  A revision this tab has not seen means the text under the cursor is not the text on the device. */
export function openNoteIsStale(
  openId: string | null,
  revs: Record<string, number>,
  changed: { id: string; rev: number },
): boolean {
  if (!openId || changed.id !== openId) return false;
  const seen = revs[openId];
  return seen !== undefined && changed.rev > seen;
}
