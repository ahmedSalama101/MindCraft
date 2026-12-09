import { describe, expect, it } from "vitest";
import { commandCaret } from "./caret";

describe("where a command writes with no caret", () => {
  it("keeps the caret the surface last had", () => {
    expect(commandCaret({ start: 40, end: 52 }, 900)).toEqual({ start: 40, end: 52 });
  });

  it("goes to the end of the note, never the top, when the surface has no caret", () => {
    expect(commandCaret(null, 120)).toEqual({ start: 120, end: 120 });
  });

  it("is the only place in an empty note", () => {
    expect(commandCaret(null, 0)).toEqual({ start: 0, end: 0 });
  });

  it("treats a caret at 0 as a caret, not as absence", () => {
    // Someone who put the caret on line one and pressed Bold meant line one.
    expect(commandCaret({ start: 0, end: 0 }, 120)).toEqual({ start: 0, end: 0 });
  });
});
