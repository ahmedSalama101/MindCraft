import { describe, expect, it } from "vitest";
import type { Note } from "./notes";
import { UNDO_CAP, describeDelete, describeRename, peekUndo, popUndo, pushUndo, type UndoEntry } from "./undo";
import { softDelete } from "./trash";

const mk = (over: Partial<Note> = {}): Note => ({ id: "a1", title: "Ideas", folder: "", content: "x", created: 1, updated: 1, ...over });
const entry = (label: string, notes: Note[] = [mk()]): UndoEntry => ({ label, at: 1, notes });

describe("the undo stack", () => {
  it("returns the newest entry first", () => {
    const stack = pushUndo(pushUndo([], entry("first")), entry("second"));
    expect(peekUndo(stack)?.label).toBe("second");
  });

  it("drops the oldest entry once it is full", () => {
    let stack: UndoEntry[] = [];
    for (let i = 0; i < UNDO_CAP + 3; i++) stack = pushUndo(stack, entry(`op ${i}`));
    expect(stack).toHaveLength(UNDO_CAP);
    expect(stack[0].label).toBe("op 3");
    expect(peekUndo(stack)?.label).toBe(`op ${UNDO_CAP + 2}`);
  });

  it("pops one entry and leaves the rest in order", () => {
    const stack = pushUndo(pushUndo([], entry("first")), entry("second"));
    const { entry: top, rest } = popUndo(stack);
    expect(top?.label).toBe("second");
    expect(rest.map((e) => e.label)).toEqual(["first"]);
  });

  it("reports nothing to undo on an empty stack", () => {
    expect(popUndo([])).toEqual({ entry: null, rest: [] });
    expect(peekUndo([])).toBeNull();
  });
});

describe("undoing a delete", () => {
  it("puts the notebook back exactly as it was", () => {
    const before = [mk({ id: "a1", content: "one" }), mk({ id: "b2", content: "two" })];
    const afterDelete = softDelete(before, "a1", 500);
    const stack = pushUndo([], { label: describeDelete("Ideas"), at: 500, notes: before });
    const { entry: top } = popUndo(stack);
    expect(top!.notes).toEqual(before);
    expect(top!.notes).not.toEqual(afterDelete);
    expect(top!.notes[0].deletedAt).toBeUndefined();
  });
});

describe("labels", () => {
  it("name the operation in words a person can read", () => {
    expect(describeDelete("Reading list")).toBe('Delete "Reading list"');
    expect(describeRename("Ideas", "Ideas 2")).toBe('Rename "Ideas" to "Ideas 2"');
  });
});
