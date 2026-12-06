import { describe, expect, it } from "vitest";
import { buildIndex, rank, rankWith } from "./retrieval";
import type { Note } from "./notes";

const mk = (over: Partial<Note> = {}): Note => ({ id: "a1", title: "Ideas", folder: "", content: "", created: 1, updated: 1, ...over });

const ids = (notes: { note: Note }[]) => notes.map((r) => r.note.id);

describe("ranking", () => {
  it("finds the note that holds the words, and says which signal found it", () => {
    const notes = [
      mk({ id: "budget", title: "Year budget", content: "the budget for the year is set" }),
      mk({ id: "garden", title: "Garden", content: "tomatoes and basil" }),
    ];
    const out = rank(notes, "budget");
    expect(ids(out)).toEqual(["budget"]);
    expect(out[0].why).toContain("words");
  });

  it("prefers the note whose title is the word over one that mentions it in passing", () => {
    const notes = [
      mk({ id: "title", title: "Budget", content: "notes here" }),
      mk({ id: "body", title: "Other", content: "budget notes here" }),
    ];
    expect(ids(rank(notes, "budget"))[0]).toBe("title");
  });

  it("lifts a note that carries the question's tag above an equal note without it", () => {
    const notes = [
      mk({ id: "plain", title: "One", content: "budget lines" }),
      mk({ id: "tagged", title: "Two", content: "budget lines\n\n#budget" }),
    ];
    const out = rank(notes, "budget");
    expect(out[0].note.id).toBe("tagged");
    expect(out[0].why).toContain("tags/links");
  });

  it("reaches a linked note the words never mention, because the open note points at it", () => {
    const open = mk({ id: "open", title: "Plan", content: "see [[Roadmap]] for the order" });
    const target = mk({ id: "roadmap", title: "Roadmap", content: "phases and gates" });
    const unrelated = mk({ id: "other", title: "Shopping", content: "milk" });
    const out = rankWith(buildIndex([open, target, unrelated]), "zzzz", { boostId: "open" });
    expect(ids(out)).toEqual(["roadmap"]);
    expect(out[0].why).toContain("tags/links");
  });

  it("never adds a note just because it is new", () => {
    const notes = [
      mk({ id: "old", title: "Budget", content: "budget set", updated: 1 }),
      mk({ id: "new", title: "Fresh", content: "nothing to do with it", updated: Date.now() }),
    ];
    expect(ids(rank(notes, "budget"))).toEqual(["old"]);
  });

  it("returns nothing at all when no note matches, so the panel can say so instead of guessing", () => {
    const notes = [mk({ id: "a", title: "Garden", content: "tomatoes" })];
    expect(rank(notes, "quantum chromodynamics")).toEqual([]);
    expect(rank(notes, "")).toEqual([]);
    expect(rank([], "anything")).toEqual([]);
  });

  it("orders a tie the same way every time: newer first, then by id", () => {
    const notes = [
      mk({ id: "b", title: "Same", content: "budget", updated: 5 }),
      mk({ id: "a", title: "Same", content: "budget", updated: 5 }),
      mk({ id: "c", title: "Same", content: "budget", updated: 9 }),
    ];
    const first = ids(rank(notes, "budget"));
    expect(first).toEqual(["c", "a", "b"]);
    expect(ids(rank(notes, "budget"))).toEqual(first);
    expect(ids(rank([...notes].reverse(), "budget"))).toEqual(first);
  });

  it("gives the open note its small boost when the words are a tie", () => {
    const notes = [
      mk({ id: "x", title: "Same", content: "budget", updated: 5 }),
      mk({ id: "y", title: "Same", content: "budget", updated: 5 }),
    ];
    expect(ids(rank(notes, "budget", { boostId: "y" }))[0]).toBe("y");
  });

  it("matches Arabic through its letter spellings and the definite article", () => {
    const notes = [mk({ id: "ar", title: "خطة", content: "المشروع الجديد بيبدأ في مارس" })];
    expect(ids(rank(notes, "مشروع"))).toEqual(["ar"]);
    expect(ids(rank(notes, "المشروع"))).toEqual(["ar"]);
  });

  it("caps the list at the limit it is given", () => {
    const notes = Array.from({ length: 9 }, (_, i) => mk({ id: `n${i}`, title: `Budget ${i}`, content: "budget" }));
    expect(rank(notes, "budget")).toHaveLength(6);
    expect(rank(notes, "budget", { limit: 2 })).toHaveLength(2);
  });
});
