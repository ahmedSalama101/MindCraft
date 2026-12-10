import { describe, expect, it } from "vitest";
import { SELECTION_ACTIONS, SELECTION_LIMIT, replaceSelection, selectionMessages, selectionProblem, selectionSystem } from "./selection-actions";

describe("what a selection can carry", () => {
  it("asks for a sentence rather than a word", () => {
    expect(selectionProblem("")).toBe("Select some text first.");
    expect(selectionProblem("   \n  ")).toBe("Select some text first.");
    expect(selectionProblem("hello")).toBe("Select a sentence, not a word.");
    expect(selectionProblem("--- *** ---")).toBe("There is no text in that selection.");
    expect(selectionProblem("Rent, bills and the service charge.")).toBeNull();
    expect(selectionProblem("خطة التوفير الشهرية")).toBeNull();
  });

  it("sends the selection alone, capped, and never the note around it", () => {
    const long = "x".repeat(SELECTION_LIMIT + 500);
    const [message] = selectionMessages("summarize", long);
    expect(message.content).toHaveLength(SELECTION_LIMIT);
    expect(selectionMessages("summarize", "The flat costs nine thousand a month.")[0].content).toBe("The flat costs nine thousand a month.");
  });

  it("asks for the text alone, so a result can go back into the note", () => {
    for (const action of Object.keys(SELECTION_ACTIONS) as (keyof typeof SELECTION_ACTIONS)[]) {
      expect(selectionSystem(action)).toMatch(/no preamble/);
    }
  });
});

describe("replacing a selection", () => {
  const note = "First line.\nThe flat costs nine thousand a month.\nLast line.";

  it("replaces exactly the range and leaves the rest alone", () => {
    const start = note.indexOf("The flat");
    const end = note.indexOf("month.") + "month.".length;
    const next = replaceSelection(note, start, end, "The flat costs about nine thousand.");
    expect(next).toBe("First line.\nThe flat costs about nine thousand.\nLast line.");
  });

  it("refuses a range the note no longer has", () => {
    expect(replaceSelection(note, 0, 0, "x")).toBeNull();
    expect(replaceSelection(note, 5, 3, "x")).toBeNull();
    expect(replaceSelection(note, -1, 4, "x")).toBeNull();
    expect(replaceSelection(note, 0, note.length + 1, "x")).toBeNull();
    expect(replaceSelection(note, 1.5, 4, "x")).toBeNull();
  });
});
