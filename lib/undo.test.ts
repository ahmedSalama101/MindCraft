import { describe, expect, it } from "vitest";
import type { Note } from "./notes";
import { UNDO_CAP, describeDelete, peekUndo, popUndo, pushUndo, undoDelete, type UndoEntry } from "./undo";
import { softDelete } from "./trash";

const mk = (over: Partial<Note> = {}): Note => ({ id: "a1", title: "Ideas", folder: "", content: "x", created: 1, updated: 1, ...over });
const entry = (id: string, title = "Ideas"): UndoEntry => ({ id, title, at: 1 });

describe("the undo stack", () => {
  it("returns the newest entry first", () => {
    const stack = pushUndo(pushUndo([], entry("a1")), entry("b2"));
    expect(peekUndo(stack)?.id).toBe("b2");
  });

  it("drops the oldest entry once it is full", () => {
    let stack: UndoEntry[] = [];
    for (let i = 0; i < UNDO_CAP + 3; i++) stack = pushUndo(stack, entry(`id-${i}`));
    expect(stack).toHaveLength(UNDO_CAP);
    expect(stack[0].id).toBe("id-3");
    expect(peekUndo(stack)?.id).toBe(`id-${UNDO_CAP + 2}`);
  });

  it("pops one entry and leaves the rest in order", () => {
    const stack = pushUndo(pushUndo([], entry("a1")), entry("b2"));
    const { entry: top, rest } = popUndo(stack);
    expect(top?.id).toBe("b2");
    expect(rest.map((e) => e.id)).toEqual(["a1"]);
  });

  it("reports nothing to undo on an empty stack", () => {
    expect(popUndo([])).toEqual({ entry: null, rest: [] });
    expect(peekUndo([])).toBeNull();
  });
});

describe("undoing a delete", () => {
  it("brings back the deleted note", () => {
    const notes = [mk({ id: "a1" }), mk({ id: "b2", title: "Other" })];
    const afterDelete = softDelete(notes, "a1", 500);
    const outcome = undoDelete(afterDelete, entry("a1"), 900);
    expect(outcome.restored).toBe(true);
    expect(outcome.notes.find((n) => n.id === "a1")?.deletedAt).toBeUndefined();
    expect(outcome.notes).toHaveLength(2);
  });

  it("does not touch a note created after the delete", () => {
    const afterDelete = softDelete([mk({ id: "a1" })], "a1", 500);
    const created = { id: "c3", title: "Written later", folder: "", content: "important", created: 600, updated: 600 };
    const outcome = undoDelete([created, ...afterDelete], entry("a1"), 900);
    expect(outcome.notes.find((n) => n.id === "c3")).toEqual(created);
    expect(outcome.notes).toHaveLength(2);
  });

  it("does not revert an edit made after the delete", () => {
    const afterDelete = softDelete([mk({ id: "a1" }), mk({ id: "b2", title: "Other", content: "v1" })], "a1", 500);
    const edited = afterDelete.map((n) => (n.id === "b2" ? { ...n, content: "edited after the delete", updated: 700 } : n));
    const outcome = undoDelete(edited, entry("a1"), 900);
    expect(outcome.notes.find((n) => n.id === "b2")?.content).toBe("edited after the delete");
  });

  it("says so when the note is no longer in the trash", () => {
    const emptied: Note[] = [mk({ id: "b2", title: "Other" })];
    const outcome = undoDelete(emptied, entry("a1"), 900);
    expect(outcome.restored).toBe(false);
    expect(outcome.notes).toBe(emptied);
  });

  it("resolves a title collision instead of creating two notes with one title", () => {
    const notes = [mk({ id: "a1", title: "Ideas" }), mk({ id: "b2", title: "Ideas", content: "# Ideas\n\nnew one" })];
    const afterDelete = softDelete(notes, "a1", 500);
    const outcome = undoDelete(afterDelete, entry("a1"), 900);
    expect(outcome.restored).toBe(true);
    const titles = outcome.notes.filter((n) => n.deletedAt === undefined).map((n) => n.title);
    expect(new Set(titles).size).toBe(titles.length);
  });
});

describe("labels", () => {
  it("names the operation in words a person can read", () => {
    expect(describeDelete("Reading list")).toBe('Delete "Reading list"');
  });
});
