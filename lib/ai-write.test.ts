import { describe, expect, it } from "vitest";
import { AI_AUTHOR, parseWritten, takenLine, writeTarget } from "./ai-write";
import { sanitizeNotes, type Note } from "./notes";
import { basicProperties } from "./property-basics";

const mk = (over: Partial<Note> = {}): Note => ({ id: "a1bc", title: "Alpha", folder: "", content: "# Alpha\n\nhello", created: 1, updated: 1, ...over });

describe("the note the assistant wrote is read off its own text", () => {
  it("takes the H1 as the title and keeps the whole note as the body", () => {
    const { title, body } = parseWritten("# Reading list\n\n- one\n- two", "fallback");
    expect(title).toBe("Reading list");
    expect(body).toBe("# Reading list\n\n- one\n- two");
  });

  it("strips a code fence the model wrapped the note in", () => {
    const { title, body } = parseWritten("```markdown\n# Plan\n\nDo the thing.\n```", "fallback");
    expect(title).toBe("Plan");
    expect(body).toBe("# Plan\n\nDo the thing.");
  });

  it("falls back to the name it was given when there is no H1", () => {
    const { title } = parseWritten("Just a paragraph.", "Weekly plan");
    expect(title).toBe("Weekly plan");
  });

  it("keeps the title a length a note can hold", () => {
    const { title } = parseWritten(`# ${"long ".repeat(40)}`, "fallback");
    expect(title.length).toBe(80);
  });

  it("still makes a note out of an empty reply rather than an empty title", () => {
    const { title, body } = parseWritten("   ", "  ");
    expect(title).toBe("Untitled");
    expect(body).toBe("# Untitled\n\n");
  });
});

describe("a title that is already taken is said out loud, never overwritten", () => {
  it("keeps the name when it is free", () => {
    const t = writeTarget([mk({ title: "Alpha" })], "Gamma");
    expect(t).toEqual({ title: "Gamma" });
    expect(takenLine(t)).toBe("");
  });

  it("moves to the name the create command would give it, and names the note it left alone", () => {
    const t = writeTarget([mk({ title: "Alpha" })], "Alpha");
    expect(t).toEqual({ title: "Alpha 2", takenBy: "Alpha" });
    expect(takenLine(t)).toContain("Alpha");
    expect(takenLine(t)).toContain("Alpha 2");
    expect(takenLine(t)).toContain("leaves that one alone");
  });

  it("counts past a copy that is already there", () => {
    expect(writeTarget([mk({ title: "Alpha" }), mk({ id: "a2bc", title: "Alpha 2" })], "Alpha")).toEqual({ title: "Alpha 3", takenBy: "Alpha" });
  });

  it("matches a taken name the way the rest of the app does", () => {
    expect(writeTarget([mk({ title: "Alpha" })], "  alpha ").title).toBe("alpha 2");
  });
});

describe("who wrote the note travels with the note", () => {
  it("keeps the assistant's mark through a read of the device", () => {
    const [note] = sanitizeNotes([{ ...mk(), writtenBy: "ai" }]);
    expect(note.writtenBy).toBe("ai");
  });

  it("drops any other value, so a record cannot invent an author", () => {
    const [note] = sanitizeNotes([{ ...mk(), writtenBy: "someone" }]);
    expect(note.writtenBy).toBeUndefined();
  });

  it("names the author the properties bar shows", () => {
    expect(AI_AUTHOR).toBe("Assistant");
    // The bar's own rule, checked here because it is the same promise: a row for the creator, and a value he
    // wrote himself still wins over it.
    const rows = basicProperties({ created: 1, updated: 1, author: AI_AUTHOR }, []);
    expect(rows.find((r) => r.key === "author")?.values).toEqual(["Assistant"]);
    expect(basicProperties({ created: 1, updated: 1, author: AI_AUTHOR }, ["author"]).some((r) => r.key === "author")).toBe(false);
  });
});
