import { describe, expect, it } from "vitest";
import {
  DEFAULT_MERGE_WINDOW_MS, canRedo, canUndo, confirmRedo, confirmUndo, createHistory,
  peekRedo, peekUndo, record, redoLabel, undoLabel,
} from "./history";
import type { HistoryEntry } from "./types";

const entry = (over: Partial<HistoryEntry> = {}): HistoryEntry => ({
  commandId: "text.edit",
  label: "Edit note",
  at: 1000,
  forward: { id: "text.edit", args: { noteId: "a1", content: "b", at: 1000 } },
  inverse: { kind: "command", call: { id: "text.edit", args: { noteId: "a1", content: "a", at: 1000 } } },
  mergeKey: "text.edit:a1",
  ...over,
});

describe("createHistory", () => {
  it("refuses a cap that is not a positive whole number", () => {
    expect(() => createHistory(0)).toThrow(/positive whole number/);
    expect(() => createHistory(1.5)).toThrow(/positive whole number/);
  });
});

describe("record", () => {
  it("merges two edits to the same note inside the window into one entry", () => {
    const h = record(record(createHistory(), entry()), entry({ at: 1000 + DEFAULT_MERGE_WINDOW_MS }));
    expect(h.past).toHaveLength(1);
    // The newest call is what redo replays.
    expect(h.past[0].forward.args.content).toBe("b");
    expect(h.past[0].at).toBe(2000);
  });

  it("keeps the first inverse, so undo restores the text from before the first keystroke", () => {
    const first = entry({ at: 1000 });
    const second = entry({
      at: 1500,
      forward: { id: "text.edit", args: { noteId: "a1", content: "c", at: 1500 } },
      inverse: { kind: "command", call: { id: "text.edit", args: { noteId: "a1", content: "b", at: 1500 } } },
    });
    const h = record(record(createHistory(), first), second);
    expect(h.past).toHaveLength(1);
    expect(h.past[0].inverse).toEqual(first.inverse);
  });

  it("stops merging after a pause longer than the window", () => {
    const h = record(record(createHistory(), entry()), entry({ at: 1000 + DEFAULT_MERGE_WINDOW_MS + 1 }));
    expect(h.past).toHaveLength(2);
  });

  it("does not merge two different notes", () => {
    const other = entry({ mergeKey: "text.edit:b2", forward: { id: "text.edit", args: { noteId: "b2", content: "b", at: 1100 } } });
    const h = record(record(createHistory(), entry()), other);
    expect(h.past).toHaveLength(2);
  });

  it("does not merge two different commands", () => {
    const other = entry({ commandId: "capture.append", mergeKey: "text.edit:a1" });
    const h = record(record(createHistory(), entry()), other);
    expect(h.past).toHaveLength(2);
  });

  it("never merges an entry with no merge key", () => {
    const h = record(record(createHistory(), entry({ mergeKey: null })), entry({ mergeKey: null, at: 1100 }));
    expect(h.past).toHaveLength(2);
  });

  it("clears the redo stack when a new step is recorded", () => {
    const recorded = record(createHistory(), entry());
    const undone = confirmUndo(recorded);
    expect(canRedo(undone)).toBe(true);
    const afterNewStep = record(undone, entry({ at: 5000, mergeKey: null }));
    expect(canRedo(afterNewStep)).toBe(false);
  });

  it("drops the oldest entry past the cap", () => {
    let h = createHistory(2);
    for (const at of [1, 2, 3]) h = record(h, entry({ at, mergeKey: null }));
    expect(h.past.map((e) => e.at)).toEqual([2, 3]);
  });
});

describe("peek and confirm", () => {
  it("moves an entry from past to future only when the undo is confirmed", () => {
    const h = record(createHistory(), entry());
    const peeked = peekUndo(h);
    expect(peeked).not.toBeNull();
    expect(h.past).toHaveLength(1);

    const afterUndo = confirmUndo(h);
    expect(afterUndo.past).toHaveLength(0);
    expect(afterUndo.future).toHaveLength(1);

    const afterRedo = confirmRedo(afterUndo);
    expect(afterRedo.past).toHaveLength(1);
    expect(afterRedo.future).toHaveLength(0);
  });

  it("is a no-op when there is nothing to move", () => {
    const h = createHistory();
    expect(confirmUndo(h)).toBe(h);
    expect(confirmRedo(h)).toBe(h);
  });

  it("names the step the buttons would take", () => {
    const h = record(createHistory(), entry({ label: "Edit note" }));
    expect(undoLabel(h)).toBe("Edit note");
    expect(redoLabel(h)).toBeNull();
    expect(undoLabel(confirmUndo(h))).toBeNull();
    expect(redoLabel(confirmUndo(h))).toBe("Edit note");
  });
});

describe("canUndo and canRedo", () => {
  it("are false on a fresh history", () => {
    const h = createHistory();
    expect(canUndo(h)).toBe(false);
    expect(canRedo(h)).toBe(false);
  });
});
