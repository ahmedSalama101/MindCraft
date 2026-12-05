import type { Note } from "./notes";
import { restoreNote } from "./trash";

/** Undo for a delete, and only for a delete.
 *
 *  An entry names one note. Undoing it clears that note's `deletedAt` and touches nothing else, so a
 *  note created, edited or renamed after the delete is never reverted or lost. An earlier version kept
 *  a copy of the whole notes array and put it back, which meant one Undo could silently undo someone's
 *  work on a different note. This cannot.
 *
 *  Entries live in memory only; the trash is the durable path and does not depend on this stack. */
export type UndoEntry = { id: string; title: string; at: number };
export const UNDO_CAP = 20;

export function pushUndo(stack: UndoEntry[], entry: UndoEntry, cap = UNDO_CAP): UndoEntry[] {
  const next = [...stack, entry];
  return next.length > cap ? next.slice(next.length - cap) : next;
}

export function peekUndo(stack: UndoEntry[]): UndoEntry | null {
  return stack.length ? stack[stack.length - 1] : null;
}

export function popUndo(stack: UndoEntry[]): { entry: UndoEntry | null; rest: UndoEntry[] } {
  if (!stack.length) return { entry: null, rest: stack };
  return { entry: stack[stack.length - 1], rest: stack.slice(0, -1) };
}

export const describeDelete = (title: string) => `Delete "${title}"`;

/** Undoes one delete. Reports whether the note was still in the trash, so the caller can say so
 *  instead of pretending it worked. */
export function undoDelete(notes: Note[], entry: UndoEntry, at = Date.now()): { notes: Note[]; restored: boolean } {
  const target = notes.find((n) => n.id === entry.id);
  if (!target || target.deletedAt === undefined) return { notes, restored: false };
  return { notes: restoreNote(notes, entry.id, at).notes, restored: true };
}
