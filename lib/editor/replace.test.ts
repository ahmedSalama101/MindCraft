import { describe, expect, it } from "vitest";
import { describePlan, planAcrossNotes, replaceAll, replaceMatch } from "./replace";

describe("replaceAll", () => {
  it("replaces every match and reports where the caret belongs", () => {
    const out = replaceAll("one two one", "one", "1");
    expect(out.text).toBe("1 two 1");
    expect(out.count).toBe(2);
    expect(out.caret).toBe(9);
  });

  it("inserts the replacement exactly as typed, without expanding $ patterns", () => {
    const out = replaceAll("cat cat", "cat", "$& $1 $$ $`");
    expect(out.text).toBe("$& $1 $$ $` $& $1 $$ $`");
  });

  it("does not treat the query as a pattern", () => {
    expect(replaceAll("a.b axb", "a.b", "X").text).toBe("X axb");
    expect(replaceAll("f(x)", "(", "[").text).toBe("f[x)");
  });

  it("is case-insensitive by default and keeps the replacement's own case", () => {
    expect(replaceAll("One one ONE", "one", "1").text).toBe("1 1 1");
    expect(replaceAll("One one ONE", "one", "1", { caseSensitive: true }).text).toBe("One 1 ONE");
  });

  it("leaves the text alone when nothing matches", () => {
    const out = replaceAll("hello", "zzz", "x");
    expect(out).toEqual({ text: "hello", count: 0, caret: null });
  });

  it("replaces nothing for an empty query", () => {
    expect(replaceAll("hello", "", "x")).toEqual({ text: "hello", count: 0, caret: null });
  });

  it("can delete a match by replacing it with nothing", () => {
    expect(replaceAll("a-b-c", "-", "").text).toBe("abc");
  });

  it("works on Arabic", () => {
    expect(replaceAll("اكتب هنا ثم اكتب", "اكتب", "سجل").text).toBe("سجل هنا ثم سجل");
  });

  it("respects whole word", () => {
    expect(replaceAll("cat concat cat", "cat", "dog", { wholeWord: true }).text).toBe("dog concat dog");
  });
});

describe("replaceMatch", () => {
  it("replaces only the match at the given offset", () => {
    const out = replaceMatch("one two one", "one", "1", 8);
    expect(out.text).toBe("one two 1");
    expect(out.count).toBe(1);
    expect(out.caret).toBe(9);
  });

  it("refuses when no match starts there, instead of guessing", () => {
    const out = replaceMatch("one two one", "one", "1", 4);
    expect(out).toEqual({ text: "one two one", count: 0, caret: null });
  });

  it("does not let a replacement be matched again", () => {
    // Replacing "a" with "aa" at one offset must not then match the text it just wrote.
    const out = replaceMatch("aaa", "a", "aa", 0);
    expect(out.text).toBe("aaaa");
    expect(out.count).toBe(1);
  });
});

describe("planAcrossNotes", () => {
  const notes = [
    { id: "a1", title: "Alpha", content: "the cat sat" },
    { id: "b2", title: "Beta", content: "no animals here" },
    { id: "c3", title: "Gamma", content: "cat cat" },
  ];

  it("counts the matches per note and skips notes with none", () => {
    const plan = planAcrossNotes(notes, "cat");
    expect(plan.total).toBe(3);
    expect(plan.notes).toEqual([
      { id: "a1", title: "Alpha", count: 1 },
      { id: "c3", title: "Gamma", count: 2 },
    ]);
  });

  it("keeps the notes in the order it was given", () => {
    const plan = planAcrossNotes([notes[2], notes[0]], "cat");
    expect(plan.notes.map((n) => n.id)).toEqual(["c3", "a1"]);
  });

  it("returns nothing for an empty query", () => {
    expect(planAcrossNotes(notes, "")).toEqual({ total: 0, notes: [] });
  });

  it("honours the find options", () => {
    expect(planAcrossNotes(notes, "cat", { wholeWord: true }).total).toBe(3);
    expect(planAcrossNotes([{ id: "x", title: "X", content: "concat" }], "cat", { wholeWord: true }).total).toBe(0);
  });
});

describe("describePlan", () => {
  it("says nothing to replace when there is nothing", () => {
    expect(describePlan({ total: 0, notes: [] })).toBe("Nothing to replace.");
  });

  it("names one note and its count", () => {
    expect(describePlan({ total: 4, notes: [{ id: "a1", title: "Alpha", count: 4 }] })).toBe(
      'Replace 4 matches in 1 note: "Alpha" (4)?'
    );
  });

  it("names every note and its count", () => {
    expect(
      describePlan({
        total: 12,
        notes: [
          { id: "a1", title: "Alpha", count: 4 },
          { id: "b2", title: "Beta", count: 5 },
          { id: "c3", title: "Gamma", count: 3 },
        ],
      })
    ).toBe('Replace 12 matches in 3 notes: "Alpha" (4), "Beta" (5), "Gamma" (3)?');
  });

  it("summarises the rest instead of listing forty notes", () => {
    const many = Array.from({ length: 9 }, (_, i) => ({ id: `n${i}`, title: `Note ${i}`, count: 1 }));
    const sentence = describePlan({ total: 9, notes: many });
    expect(sentence).toContain('"Note 0" (1)');
    expect(sentence).toContain('"Note 4" (1)');
    expect(sentence).not.toContain('"Note 5"');
    expect(sentence).toContain("and 4 more notes");
  });

  it("uses the singular where it should", () => {
    expect(describePlan({ total: 1, notes: [{ id: "a1", title: "Alpha", count: 1 }] })).toBe(
      'Replace 1 match in 1 note: "Alpha" (1)?'
    );
  });
});
