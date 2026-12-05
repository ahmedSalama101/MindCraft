import { describe, expect, it } from "vitest";
import { applyRemoteNote, applyRemoteRemoval, openNoteIsStale } from "./live-notes";
import type { Note } from "./notes";

const mk = (id: string, content: string): Note => ({ id, title: id, folder: "", content, created: 1, updated: 1 });

describe("a tab follows a change made in another tab", () => {
  it("replaces its copy of the note that changed", () => {
    const notes = [mk("a", "old"), mk("b", "b")];
    expect(applyRemoteNote(notes, mk("a", "new")).find((n) => n.id === "a")?.content).toBe("new");
  });

  it("adds a note that did not exist here, which is the note the old snapshot write used to erase", () => {
    const after = applyRemoteNote([mk("a", "a")], mk("b", "written in the other tab"));
    expect(after.map((n) => n.id)).toEqual(["a", "b"]);
  });

  it("drops a note another tab removed", () => {
    expect(applyRemoteRemoval([mk("a", "a"), mk("b", "b")], "a").map((n) => n.id)).toEqual(["b"]);
  });
});

describe("the note being edited is not written over from a stale copy", () => {
  it("is stale when another tab moved it past the revision this tab read", () => {
    expect(openNoteIsStale("a", { a: 3 }, { id: "a", rev: 4 })).toBe(true);
  });

  it("is not stale for the change this tab already read, for another note, or with nothing open", () => {
    expect(openNoteIsStale("a", { a: 3 }, { id: "a", rev: 3 })).toBe(false);
    expect(openNoteIsStale("a", { a: 3 }, { id: "b", rev: 9 })).toBe(false);
    expect(openNoteIsStale(null, {}, { id: "a", rev: 9 })).toBe(false);
  });
});
