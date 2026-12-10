import { describe, expect, it } from "vitest";
import { BINDINGS } from "./keymap";
import { noteCommands } from "./note-commands";
import {
  TIER, isSubsequence, itemsFromCommands, keyIntent, matchItem, moveSelection, pageSelection, prepare, rank, rankWithMatches, segments, tierOf,
} from "./palette";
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

describe("pageSelection", () => {
  it("moves a page and stops at the ends instead of wrapping", () => {
    expect(pageSelection(0, 1, 8, 3)).toBe(3);
    expect(pageSelection(6, 1, 8, 3)).toBe(7);
    // A page taller than the list is the whole list: Page Down goes to the last row and stays there.
    expect(pageSelection(0, 1, 8, 10)).toBe(7);
    expect(pageSelection(7, 1, 8, 10)).toBe(7);
    expect(pageSelection(2, -1, 8, 3)).toBe(0);
  });

  it("is 0 for an empty list, and steps at least one row", () => {
    expect(pageSelection(0, 1, 0, 5)).toBe(0);
    expect(pageSelection(1, 1, 5, 0)).toBe(2);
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

describe("prepare", () => {
  it("folds the alef, the alef maqsura and the ta marbuta, so a query typed without them still matches", () => {
    expect(prepare("أحمد").text).toBe("احمد");
    expect(prepare("إبراهيم").text).toBe("ابراهيم");
    expect(prepare("مصطفى").text).toBe("مصطفي");
    expect(prepare("ملاحظة").text).toBe("ملاحظه");
  });

  it("drops the marks that stand for no letter, and keeps a way back to the letters that do", () => {
    const p = prepare("مُلَاحَظَة");
    expect(p.text).toBe("ملاحظه");
    // The folded characters point at the original ones: "م" is still the first character on screen.
    expect(p.at[0]).toBe(0);
    expect(p.end[0]).toBe(1);
  });

  it("counts code points, not UTF-16 units, so an emoji in a title does not shift the map", () => {
    const p = prepare("🚀 Launch");
    expect(p.chars[0]).toBe("🚀");
    expect(p.at[0]).toBe(0);
    // The rocket is one character and two units; the "L" that follows is the third character and starts at 3.
    expect(p.chars[2]).toBe("l");
    expect(p.at[2]).toBe(3);
  });
});

describe("matchItem", () => {
  const rangesOf = (label: string, query: string, hint?: string) => matchItem({ label, hint }, query)?.ranges;

  it("reports the characters that matched, in the coordinates of the text on screen", () => {
    expect(rangesOf("New note", "new")).toEqual([[0, 3]]);
    expect(rangesOf("Open new note", "new")).toEqual([[5, 8]]);
    expect(rangesOf("Renew note", "new")).toEqual([[2, 5]]);
  });

  it("marks each character of a loose match, so the fuzzy tier is visible", () => {
    expect(rangesOf("New note", "nw")).toEqual([[0, 1], [2, 3]]);
  });

  it("points at the hint when the hint is what matched, and at nothing when the query is empty", () => {
    expect(matchItem({ label: "New note", hint: "note.create" }, "create")).toMatchObject({ where: "hint" });
    expect(matchItem({ label: "New note", hint: "note.create" }, "")?.ranges).toEqual([]);
  });

  it("marks the letters it actually found when folding changed them", () => {
    // "أ" in the label is matched by a plain alef in the query, and the mark lands on the "أ".
    expect(rangesOf("أحمد", "احمد")).toEqual([[0, 4]]);
  });

  it("finds an Arabic title typed without its hamza", () => {
    expect(tierOf(item("ملاحظات الاجتماع"), "احمد")).toBeNull();
    expect(tierOf(item("أحمد"), "احمد")).toBe(TIER.exact);
  });
});

describe("segments", () => {
  it("splits Latin text on the exact characters that matched", () => {
    expect(segments("New note", [[0, 1], [2, 3]])).toEqual([
      { text: "N", hit: true },
      { text: "e", hit: false },
      { text: "w", hit: true },
      { text: " note", hit: false },
    ]);
  });

  it("widens a mark to the whole Arabic word, because a span boundary inside a word unjoins the letters", () => {
    // "حم" is inside "محمد". Marking just those two letters would draw "مح" and "مد" as separate shapes,
    // which reads as two words; the whole word is marked instead.
    expect(segments("ملاحظة محمد", [[8, 10]])).toEqual([
      { text: "ملاحظة ", hit: false },
      { text: "محمد", hit: true },
    ]);
  });

  it("leaves a boundary alone where the letter before it does not join forward", () => {
    // Alef never joins to the letter after it, so a mark that starts there cuts nothing.
    expect(segments("الاجتماع", [[3, 8]])).toEqual([
      { text: "الا", hit: false },
      { text: "جتماع", hit: true },
    ]);
  });

  it("is the whole string, unmarked, when nothing matched", () => {
    expect(segments("New note", [])).toEqual([{ text: "New note", hit: false }]);
  });
});

describe("keyIntent", () => {
  it("moves, pages, jumps and runs", () => {
    expect(keyIntent("ArrowDown")).toEqual({ kind: "move", delta: 1 });
    expect(keyIntent("ArrowUp")).toEqual({ kind: "move", delta: -1 });
    expect(keyIntent("PageDown")).toEqual({ kind: "page", delta: 1 });
    expect(keyIntent("PageUp")).toEqual({ kind: "page", delta: -1 });
    expect(keyIntent("Home")).toEqual({ kind: "edge", to: "first" });
    expect(keyIntent("End")).toEqual({ kind: "edge", to: "last" });
    expect(keyIntent("Enter")).toEqual({ kind: "run" });
  });

  it("closes at the top and goes back one page below it", () => {
    expect(keyIntent("Escape", { depth: 0 })).toEqual({ kind: "close" });
    expect(keyIntent("Escape", { depth: 1 })).toEqual({ kind: "back" });
  });

  it("leaves the keyboard to an input method that is composing", () => {
    expect(keyIntent("Enter", { composing: true })).toEqual({ kind: "none" });
    expect(keyIntent("ArrowDown", { composing: true })).toEqual({ kind: "none" });
  });

  it("keeps Tab inside the dialog and ignores the browser's own chords", () => {
    expect(keyIntent("Tab")).toEqual({ kind: "trap" });
    expect(keyIntent("Enter", { modified: true })).toEqual({ kind: "none" });
  });
});

describe("rankWithMatches", () => {
  it("puts a tight loose match above a scattered one at the same tier", () => {
    const items = [item("No writing today"), item("New note")];
    expect(rankWithMatches(items, "nwnt").map((r) => r.item.label)).toEqual(["New note", "No writing today"]);
  });

  it("keeps the caller's order for an empty query, with nothing marked", () => {
    const items = [item("B"), item("A")];
    expect(rankWithMatches(items, "").map((r) => [r.item.label, r.match.ranges])).toEqual([["B", []], ["A", []]]);
  });
});
