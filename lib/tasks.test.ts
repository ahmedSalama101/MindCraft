import { describe, expect, it } from "vitest";
import { TASK_MARKER, toggleTaskAt } from "./tasks";

describe("toggleTaskAt", () => {
  it("ticks an empty task and empties a ticked one", () => {
    const note = "- [ ] buy milk\n- [x] call Ali\n";
    const first = toggleTaskAt(note, note.indexOf("[ ]"));
    expect(first).toBe("- [x] buy milk\n- [x] call Ali\n");
    const back = toggleTaskAt(first as string, first!.indexOf("[x] buy"));
    expect(back).toBe("- [ ] buy milk\n- [x] call Ali\n");
  });

  it("reads a capital X as ticked", () => {
    const note = "- [X] done\n";
    expect(toggleTaskAt(note, note.indexOf("["))).toBe("- [ ] done\n");
  });

  it("works on an indented item, an ordered one and one inside a quote", () => {
    expect(toggleTaskAt("  - [ ] nested\n", 4)).toBe("  - [x] nested\n");
    expect(toggleTaskAt("1. [ ] first\n", 3)).toBe("1. [x] first\n");
    expect(toggleTaskAt("> - [ ] quoted\n", 4)).toBe("> - [x] quoted\n");
  });

  it("leaves every other character of the note alone", () => {
    const note = "# Title\n\n- [ ] one\n\nsome text with [a link](x) and ==mark==\n";
    const next = toggleTaskAt(note, note.indexOf("[ ]")) as string;
    expect(next.length).toBe(note.length);
    expect(next.replace("[x]", "[ ]")).toBe(note);
  });

  it("refuses an offset that is not a task marker", () => {
    const note = "a paragraph\n\n- [ ] a task\n";
    expect(toggleTaskAt(note, 0)).toBeNull();
    expect(toggleTaskAt(note, note.indexOf("paragraph"))).toBeNull();
    expect(toggleTaskAt(note, -1)).toBeNull();
    expect(toggleTaskAt(note, note.length)).toBeNull();
    expect(toggleTaskAt(note, 1.5)).toBeNull();
  });

  it("refuses brackets that belong to a link rather than a list item", () => {
    const note = "see [x](https://example.com) and [ ] here\n";
    expect(toggleTaskAt(note, note.indexOf("[x]"))).toBeNull();
    expect(toggleTaskAt(note, note.indexOf("[ ]"))).toBeNull();
  });

  it("refuses a marker in the middle of a line", () => {
    const note = "- a task written inline - [ ] not a marker\n";
    expect(toggleTaskAt(note, note.lastIndexOf("["))).toBeNull();
  });

  it("matches the three characters of a marker and nothing else", () => {
    expect(TASK_MARKER.test("[ ]")).toBe(true);
    expect(TASK_MARKER.test("[x]")).toBe(true);
    expect(TASK_MARKER.test("[X]")).toBe(true);
    expect(TASK_MARKER.test("[y]")).toBe(false);
    expect(TASK_MARKER.test(" [ ]")).toBe(false);
  });
});
