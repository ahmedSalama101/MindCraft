import { describe, expect, it } from "vitest";
import { noteBlock, rank, related, tokenize } from "./retrieval";
import type { Note } from "./notes";

const mk = (over: Partial<Note> = {}): Note => ({ id: "a1", title: "Ideas", folder: "", content: "", created: 1, updated: 1, ...over });

describe("tokenize", () => {
  it("lowercases and splits on punctuation", () => {
    expect(tokenize("Budget, review! Team.")).toEqual(["budget", "review", "team"]);
  });

  it("drops English stopwords and one-letter words", () => {
    expect(tokenize("the idea of a plan for you")).toEqual(["idea", "plan"]);
  });

  it("normalises Arabic letters", () => {
    expect(tokenize("أحمد إبراهيم آدم")).toEqual(["احمد", "ابراهيم", "ادم"]);
    expect(tokenize("مدرسة")).toEqual(["مدرسه"]);
    expect(tokenize("مصطفى")).toEqual(["مصطفي"]);
  });

  it("removes Arabic diacritics and tatweel", () => {
    expect(tokenize("مَشْروع")).toEqual(["مشروع"]);
    expect(tokenize("مشـــروع")).toEqual(["مشروع"]);
  });

  it("drops the Arabic definite article on longer words", () => {
    expect(tokenize("المشروع")).toEqual(["مشروع"]);
    expect(tokenize("البيت")).toEqual(["بيت"]);
  });

  it("drops Arabic stopwords", () => {
    expect(tokenize("هذا هو المشروع من على")).toEqual(["مشروع"]);
  });
});

describe("rank", () => {
  const notes = [
    mk({ id: "a1", title: "Budget", content: "the budget for the quarter" }),
    mk({ id: "b2", title: "Ideas", content: "a budget idea about money" }),
    mk({ id: "c3", title: "Gardening", content: "tomatoes and basil" }),
  ];

  it("ranks a title match above a body match", () => {
    expect(rank(notes, "budget").map((r) => r.note.id)).toEqual(["a1", "b2"]);
  });

  it("returns nothing when no note matches", () => {
    expect(rank(notes, "spaceship")).toEqual([]);
  });

  it("raises the score of the note in focus", () => {
    const scoreOf = (id: string, boost?: string) => rank(notes, "budget", boost ? { boostId: boost } : {}).find((r) => r.note.id === id)!.score;
    expect(scoreOf("b2", "b2")).toBeGreaterThan(scoreOf("b2"));
    expect(scoreOf("a1", "b2")).toBe(scoreOf("a1"));
  });

  it("honours the limit", () => {
    expect(rank(notes, "budget", { limit: 1 })).toHaveLength(1);
  });

  it("ignores an empty query", () => {
    expect(rank(notes, "")).toEqual([]);
  });
});

describe("related", () => {
  const target = mk({ id: "a1", title: "Budget", content: "quarterly budget planning and money" });
  const similar = mk({ id: "b2", title: "Money", content: "money and budget planning for the quarter" });
  const unrelated = mk({ id: "c3", title: "Gardening", content: "tomatoes basil soil" });
  const linked = mk({ id: "d4", title: "Linked note", content: "budget planning money quarterly", });

  it("finds the note about the same things and leaves the unrelated one out", () => {
    const out = related([target, similar, unrelated], target).map((r) => r.note.id);
    expect(out).toContain("b2");
    expect(out).not.toContain("c3");
  });

  it("never returns the note itself", () => {
    expect(related([target, similar], target).every((r) => r.note.id !== "a1")).toBe(true);
  });

  it("skips a note the target already links to", () => {
    const withLink = mk({ id: "a1", title: "Budget", content: "quarterly budget planning and money [[Linked note]]" });
    const out = related([withLink, linked], withLink).map((r) => r.note.id);
    expect(out).not.toContain("d4");
  });

  it("returns nothing when the note is not in the list", () => {
    expect(related([similar], target)).toEqual([]);
  });
});

describe("noteBlock", () => {
  it("keeps the title and body and marks a cut", () => {
    const block = noteBlock(mk({ title: "Ideas", content: "x".repeat(50) }), 10);
    expect(block).toContain('<note title="Ideas">');
    expect(block).toContain("[…truncated]");
    expect(block.endsWith("</note>")).toBe(true);
  });

  it("replaces double quotes in the title so the block stays well formed", () => {
    expect(noteBlock(mk({ title: 'a "quoted" title', content: "b" }))).toContain("title=\"a 'quoted' title\"");
  });

  it("does not cut a short note", () => {
    expect(noteBlock(mk({ content: "short" }), 100)).not.toContain("truncated");
  });
});
