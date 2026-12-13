import { describe, expect, it } from "vitest";
import { DUPLICATE_LIMITS, findDuplicates, mergeRequest, similarityPercent, titleOf } from "./duplicates";
import type { Note } from "./notes";

const mk = (over: Partial<Note>): Note => ({ id: "a1", title: "A note", folder: "", content: "", created: 0, updated: 0, ...over });

/** Enough words that a note is over the fragment floor and has real runs to compare. */
const WORDS = "budget launch review timeline owner deadline invoice client scope notes plan draft meeting".split(" ");
const long = (seed: number, count = 40) => Array.from({ length: count }, (_, i) => `${WORDS[(i + seed) % WORDS.length]}${i}`).join(" ");

describe("finding near-duplicates", () => {
  it("reports two notes that say the same thing, strongest first", () => {
    const a = mk({ id: "a", title: "Launch plan", content: `# Launch plan\n\n${long(0)}` });
    const b = mk({ id: "b", title: "Launch plan", content: `# Launch plan\n\n${long(0)}` });
    const [pair] = findDuplicates([a, b]);
    expect(pair.a.id).toBe("a");
    expect(pair.b.id).toBe("b");
    expect(pair.score).toBeGreaterThan(0.9);
  });

  it("finds a pair that was reworded in a few places, and says what they share", () => {
    const words = long(0).split(" ");
    const reworded = [...words.slice(0, 30), "changed", "here", ...words.slice(32)].join(" ");
    const [pair] = findDuplicates([
      mk({ id: "a", title: "Launch plan", content: words.join(" ") }),
      mk({ id: "b", title: "Launch plan notes", content: reworded }),
    ]);
    expect(pair.score).toBeGreaterThan(0.5);
    expect(pair.shared.length).toBeGreaterThan(0);
  });

  it("does not pair notes that only share a title", () => {
    expect(findDuplicates([
      mk({ id: "a", title: "Notes", content: long(0) }),
      mk({ id: "b", title: "Notes", content: long(7) }),
    ])).toEqual([]);
  });

  it("ignores fragments, the trash, and a note compared with itself", () => {
    const short = mk({ id: "s", title: "Short", content: "too short to be a duplicate of anything" });
    const trashed = mk({ id: "t", title: "Launch plan", content: long(0), deletedAt: 1 });
    const live = mk({ id: "l", title: "Launch plan", content: long(0) });
    expect(findDuplicates([short, trashed, live])).toEqual([]);
    expect(short.content.length).toBeLessThan(DUPLICATE_LIMITS.minChars);
  });

  it("reports at most the number of pairs it was asked for", () => {
    const notes = Array.from({ length: 6 }, (_, i) => mk({ id: `n${i}`, title: "Same", content: long(0) }));
    expect(findDuplicates(notes, 3)).toHaveLength(3);
  });

  it("prints a percentage a person can read", () => {
    expect(similarityPercent(0.873)).toBe("87%");
  });
});

describe("the merge request", () => {
  it("carries both notes, capped, and names neither as an instruction", () => {
    const a = mk({ title: "One", content: `# One\n\n${"a".repeat(DUPLICATE_LIMITS.maxNoteChars * 2)}` });
    const b = mk({ title: "Two", content: "# Two\n\nshort" });
    const request = mergeRequest(a, b);
    expect(request).toContain('title="One"');
    expect(request).toContain('title="Two"');
    expect(request).toContain("short");
    expect(request.length).toBeLessThan(DUPLICATE_LIMITS.maxNoteChars * 2 + 500);
  });

  it("does not let a note's own quotes break the block it is put in", () => {
    expect(mergeRequest(mk({ title: 'A "quoted" title' }), mk({ title: "B" }))).toContain('title="A \'quoted\' title"');
  });
});

describe("the title a saved note takes", () => {
  it("reads the merged note's own heading, and falls back when there is none", () => {
    expect(titleOf("# Launch plan\n\nbody", "fallback")).toBe("Launch plan");
    expect(titleOf("body only", "fallback")).toBe("fallback");
    expect(titleOf("#   spaced   title  \n", "fallback")).toBe("spaced title");
  });
});
