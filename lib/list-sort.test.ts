import { describe, expect, it } from "vitest";
import { sortNotes } from "./list-sort";
import type { Note } from "./notes";

const note = (title: string, created: number, updated: number): Note => ({ id: title, title, folder: "", content: "", created, updated });

const notes = [note("Beta", 3, 10), note("alpha", 1, 30), note("Gamma", 2, 20)];

describe("sortNotes", () => {
  it("orders by title, and does not touch the list it was given", () => {
    const before = notes.map((n) => n.title);
    expect(sortNotes(notes, "title").map((n) => n.title)).toEqual(["alpha", "Beta", "Gamma"]);
    expect(notes.map((n) => n.title)).toEqual(before);
  });

  it("orders by last edited, newest first", () => {
    expect(sortNotes(notes, "updated").map((n) => n.title)).toEqual(["alpha", "Gamma", "Beta"]);
  });

  it("orders by when it was written, newest first", () => {
    expect(sortNotes(notes, "created").map((n) => n.title)).toEqual(["Beta", "Gamma", "alpha"]);
  });

  it("orders by the note's first tag, with the untagged notes together at the end", () => {
    const tagged = [note("zeta", 1, 1), note("alpha", 1, 1), note("mid", 1, 1), note("none-b", 1, 1), note("none-a", 1, 1)];
    const tags: Record<string, string[]> = { zeta: ["work"], alpha: ["ideas"], mid: ["work", "ideas"], "none-b": [], "none-a": [] };
    expect(sortNotes(tagged, "tag", (n) => tags[n.title] ?? []).map((n) => n.title)).toEqual(["alpha", "mid", "zeta", "none-a", "none-b"]);
  });

  it("breaks a tie by title, so two notes cannot swap between renders", () => {
    const tied = [note("two", 1, 5), note("one", 1, 5)];
    expect(sortNotes(tied, "updated").map((n) => n.title)).toEqual(["one", "two"]);
  });
});
