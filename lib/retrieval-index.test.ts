import { describe, expect, it } from "vitest";
import { addToIndex, buildIndex, buildIndexInSlices, emptyIndex, removeFromIndex } from "./retrieval";
import type { Note } from "./notes";

const mk = (over: Partial<Note> = {}): Note => ({ id: "a1", title: "Ideas", folder: "", content: "", created: 1, updated: 1, ...over });

const termsOf = (index: ReturnType<typeof buildIndex>, id: string) => Object.fromEntries(index.entries.get(id)!.terms);

describe("the index is built once and then maintained one note at a time", () => {
  it("indexes a note's words, and counts a title word four times", () => {
    const index = buildIndex([mk({ id: "n1", title: "Budget", content: "the budget is set" })]);
    const terms = termsOf(index, "n1");
    expect(terms.budget).toBe(5); // four from the title, one from the body
    expect(terms.set).toBe(1);
    expect(index.df.get("budget")).toBe(1);
  });

  it("keeps the same term counts as a full rebuild when one note changes", () => {
    const a = mk({ id: "n1", title: "One", content: "alpha beta" });
    const b = mk({ id: "n2", title: "Two", content: "gamma delta" });
    const incremental = buildIndex([a, b]);
    const changed = { ...b, content: "gamma epsilon", updated: 2 };
    addToIndex(incremental, changed);

    const fresh = buildIndex([a, changed]);
    expect(Object.fromEntries(incremental.df)).toEqual(Object.fromEntries(fresh.df));
    expect(incremental.totalLen).toBe(fresh.totalLen);
    expect(termsOf(incremental, "n2")).toEqual(termsOf(fresh, "n2"));
    // The word that left the note left the index with it: no count is left pointing at a note that no longer
    // holds it.
    expect(incremental.df.get("delta")).toBeUndefined();
  });

  it("drops a deleted note's words out of the document frequencies", () => {
    const index = buildIndex([mk({ id: "n1", content: "alpha" }), mk({ id: "n2", content: "alpha" })]);
    expect(index.df.get("alpha")).toBe(2);
    removeFromIndex(index, "n2");
    expect(index.df.get("alpha")).toBe(1);
    expect(index.entries.has("n2")).toBe(false);
    const left = termsOf(index, "n1");
    expect(index.totalLen).toBe(Object.values(left).reduce((a, b) => a + b, 0));
  });

  it("ignores a removal it does not know about, so a double delete is not a crash", () => {
    const index = buildIndex([mk({ id: "n1", content: "alpha" })]);
    removeFromIndex(index, "n1");
    expect(() => removeFromIndex(index, "n1")).not.toThrow();
    expect(index.entries.size).toBe(0);
    expect(index.totalLen).toBe(0);
  });

  it("does not index frontmatter or comments, which the note deliberately keeps out of its prose", () => {
    const index = buildIndex([mk({ id: "n1", content: "---\nstatus: secretword\n---\n\nvisible words\n\n%%hiddenword%%\n" })]);
    const terms = termsOf(index, "n1");
    expect(terms.visible).toBe(1);
    expect(terms.secretword).toBeUndefined();
    expect(terms.hiddenword).toBeUndefined();
  });

  it("keeps a very large note findable by title without tokenizing its body", () => {
    const huge = mk({ id: "big", title: "Long record", content: "x".repeat(200_001) });
    const index = buildIndex([huge]);
    expect(index.titleOnly.has("big")).toBe(true);
    expect(termsOf(index, "big").long).toBe(4);
    expect(index.entries.get("big")!.len).toBe(8);
  });

  it("builds in slices to the same index as one pass, and reports progress", async () => {
    const notes = Array.from({ length: 7 }, (_, i) => mk({ id: `n${i}`, title: `Note ${i}`, content: `word${i} shared` }));
    const seen: number[] = [];
    const sliced = await buildIndexInSlices(notes, {
      sliceSize: 3,
      now: 123,
      yieldTo: async () => {},
      onProgress: (done, total) => { expect(total).toBe(7); seen.push(done); },
    });
    const one = buildIndex(notes, 123);
    expect(Object.fromEntries(sliced.df)).toEqual(Object.fromEntries(one.df));
    expect(sliced.totalLen).toBe(one.totalLen);
    expect(sliced.builtAt).toBe(123);
    expect(seen).toEqual([3, 6, 7]);
  });

  it("starts empty and stays usable when there is nothing to index", () => {
    const index = emptyIndex();
    expect(index.entries.size).toBe(0);
    expect(index.totalLen).toBe(0);
  });
});
