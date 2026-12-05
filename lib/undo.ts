import type { Note } from "./notes";

/** App-level undo for the operations a phone cannot undo otherwise: a delete, and a rename that
 *  rewrote links across the notebook. The entry keeps the notes array from just before the operation,
 *  so undo is exact rather than a re-derivation that could differ. Entries live in memory only and the
 *  stack is capped, so this costs a handful of arrays and nothing on disk. */
export type UndoEntry = { label: string; at: number; notes: Note[] };
export const UNDO_CAP = 10;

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
export const describeRename = (from: string, to: string) => `Rename "${from}" to "${to}"`;
