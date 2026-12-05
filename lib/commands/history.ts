import type { HistoryEntry } from "./types";

/** The undo stack. In memory only: ADR-0014:24 says history is not persisted in Phase 1B, so a reload
 *  starts empty and the UI says so.
 *
 *  One stack ordered by time, not one stack per note. An entry names the note it changed, so undoing it
 *  touches only that note, which is the property ADR-0014 asks for; but Cmd+Z means "the last thing I
 *  did", whatever note it was on. A per-note stack would make the shortcut do nothing after switching
 *  notes, which is not what anyone expects from it.
 */

export type History = { past: HistoryEntry[]; future: HistoryEntry[]; cap: number };

export const DEFAULT_CAP = 200;

/** Consecutive edits to the same note closer together than this merge into one entry (ADR-0014:25).
 *  The value is a starting point to tune by measurement, not a decision. */
export const DEFAULT_MERGE_WINDOW_MS = 1000;

export function createHistory(cap: number = DEFAULT_CAP): History {
  if (!Number.isInteger(cap) || cap < 1) throw new Error("A history cap must be a positive whole number.");
  return { past: [], future: [], cap };
}

/** Records a committed step.
 *
 *  Two consecutive edits to the same note within the merge window become one entry: the newer call
 *  becomes what redo replays, and the older inverse is kept, because that inverse restores the text from
 *  before the first keystroke. Anything else starts a new entry, and any new entry clears the redo
 *  stack, because the future it described no longer follows from the present.
 */
export function record(
  history: History,
  entry: HistoryEntry,
  opts: { mergeWindowMs?: number } = {},
): History {
  const window = opts.mergeWindowMs ?? DEFAULT_MERGE_WINDOW_MS;
  const past = history.past;
  const last = past.length ? past[past.length - 1] : null;

  const mergeable =
    last !== null &&
    entry.mergeKey !== null &&
    last.mergeKey === entry.mergeKey &&
    last.commandId === entry.commandId &&
    entry.at >= last.at &&
    entry.at - last.at <= window;

  const nextPast = mergeable
    ? [...past.slice(0, -1), { ...last, at: entry.at, forward: entry.forward, label: entry.label }]
    : [...past, entry];

  return {
    past: nextPast.length > history.cap ? nextPast.slice(nextPast.length - history.cap) : nextPast,
    future: [],
    cap: history.cap,
  };
}

export const canUndo = (history: History) => history.past.length > 0;
export const canRedo = (history: History) => history.future.length > 0;

/** The step undo would reverse, without touching the stacks. Applying it can still fail, and a failed
 *  undo must leave the history exactly as it was, which is why this is a peek and not a pop. */
export function peekUndo(history: History): HistoryEntry | null {
  return history.past.length ? history.past[history.past.length - 1] : null;
}

export function peekRedo(history: History): HistoryEntry | null {
  return history.future.length ? history.future[history.future.length - 1] : null;
}

/** Called only after the inverse has been applied successfully. */
export function confirmUndo(history: History): History {
  const entry = peekUndo(history);
  if (!entry) return history;
  return {
    past: history.past.slice(0, -1),
    future: [...history.future, entry],
    cap: history.cap,
  };
}

/** Called only after the forward call has been re-applied successfully. */
export function confirmRedo(history: History): History {
  const entry = peekRedo(history);
  if (!entry) return history;
  return {
    past: [...history.past, entry],
    future: history.future.slice(0, -1),
    cap: history.cap,
  };
}

/** What the UI shows next to the undo button. Empty when there is nothing to reverse. */
export function undoLabel(history: History): string | null {
  return peekUndo(history)?.label ?? null;
}

export function redoLabel(history: History): string | null {
  return peekRedo(history)?.label ?? null;
}
