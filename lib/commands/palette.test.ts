import { describe, expect, it } from "vitest";
import { BINDINGS } from "./keymap";
import { noteCommands } from "./note-commands";
import { TIER, isSubsequence, itemsFromCommands, moveSelection, rank, tierOf } from "./palette";
import type { NotesState } from "./types";

const item = (label: string, hint?: string) => ({ label, hint });

describe("tierOf", () => {
  it("ranks an exact label above everything", () => {
    expect(tierOf(item("New note"), "New note")).toBe(TIER.exact);
    expect(tierOf(item("new note"), "  NEW NOTE  ")).toBe(TIER.exact);
  });

  it("ranks a prefix above a word start, a word start above a substring", () => {
    expect(tierOf(item("New note"), "new")).toBe(TIER.prefix);
    expect(tierOf(item("Open new note"), "new")).toBe(TIER.word);
    expect(tierOf(item("Renew note"), "new")).toBe(TIER.contains);
  });

  it("finds a match in the hint only after the label", () => {
    expect(tierOf(item("New note", "note.create"), "create")).toBe(TIER.hint);
  });

  it("falls back to a subsequence", () => {
    expect(tierOf(item("New note"), "nwnt")).toBe(TIER.subsequence);
  });

  it("returns null when nothing matches", () => {
    expect(tierOf(item("New note"), "zzz")).toBeNull();
  });

  it("matches Arabic labels", () => {
    expect(tierOf(item("ملاحظة جديدة"), "ملاحظة")).toBe(TIER.prefix);
    expect(tierOf(item("ملاحظة جديدة"), "جديدة")).toBe(TIER.word);
  });
});

describe("isSubsequence", () => {
  it("is true when the letters appear in order", () => {
    expect(isSubsequence("new note", "nnt")).toBe(true);
  });

  it("is false when they do not", () => {
    expect(isSubsequence("new note", "tnn")).toBe(false);
  });

  it("is true for an empty query", () => {
    expect(isSubsequence("anything", "")).toBe(true);
  });
});

describe("rank", () => {
  const items = [item("New note"), item("Open new note"), item("New folder"), item("Renew note"), item("Delete note")];

  it("keeps the caller's order for an empty query", () => {
    expect(rank(items, "").map((i) => i.label)).toEqual(items.map((i) => i.label));
  });

  it("orders by tier, then by the order it was given", () => {
    expect(rank(items, "new").map((i) => i.label)).toEqual([
      "New note",
      "New folder",
      "Open new note",
      "Renew note",
    ]);
  });

  it("drops what does not match at all", () => {
    expect(rank(items, "zzz")).toEqual([]);
  });

  it("respects the limit after ranking, not before", () => {
    expect(rank(items, "new", 2).map((i) => i.label)).toEqual(["New note", "New folder"]);
  });

  it("treats a zero limit as nothing", () => {
    expect(rank(items, "new", 0)).toEqual([]);
  });

  it("is case-insensitive and trims the query", () => {
    expect(rank(items, "  NEW ").map((i) => i.label)[0]).toBe("New note");
  });
});

describe("moveSelection", () => {
  it("moves and wraps at both ends", () => {
    expect(moveSelection(0, 1, 3)).toBe(1);
    expect(moveSelection(2, 1, 3)).toBe(0);
    expect(moveSelection(0, -1, 3)).toBe(2);
  });

  it("clamps a stale index before moving", () => {
    expect(moveSelection(99, 1, 3)).toBe(0);
    expect(moveSelection(-5, 1, 3)).toBe(1);
  });

  it("is 0 for an empty list", () => {
    expect(moveSelection(4, 1, 0)).toBe(0);
  });
});

describe("itemsFromCommands", () => {
  const commands = noteCommands<NotesState>({ renameLinks: (content) => content });

  it("uses the command's own label, so the palette and the history cannot drift", () => {
    const items = itemsFromCommands(commands);
    const newNote = items.find((i) => i.key === "c:note.create");
    expect(newNote?.label).toBe("New note");
    expect(newNote?.hint).toBe("note.create");
  });

  it("attaches the shortcut the binding table gives a command", () => {
    const items = itemsFromCommands(commands, BINDINGS);
    expect(items.every((i) => i.shortcut === null)).toBe(true);
    expect(items).toHaveLength(commands.length);
  });

  it("shows a shortcut when the command has one", () => {
    const items = itemsFromCommands([{ ...commands[0], id: "edit.undo" }], BINDINGS);
    expect(items[0].shortcut).toBe("Cmd/Ctrl Z");
  });

  it("produces a stable key per command", () => {
    expect(itemsFromCommands(commands).map((i) => i.key)).toContain("c:text.replaceAll");
    expect(new Set(itemsFromCommands(commands).map((i) => i.key)).size).toBe(commands.length);
  });
});
