import { describe, expect, it } from "vitest";
import { countMatches, escapeForRegExp, findAll, nextMatchIndex } from "./find";

/** Every match, as `text.slice(start, end)`, which is what the highlight renderer will do. */
const slices = (text: string, query: string, opts = {}) => findAll(text, query, opts).map((m) => text.slice(m.start, m.end));
const starts = (text: string, query: string, opts = {}) => findAll(text, query, opts).map((m) => m.start);

describe("findAll offsets", () => {
  it("finds every occurrence in ASCII", () => {
    const text = "hello world hello";
    expect(starts(text, "hello")).toEqual([0, 12]);
    expect(slices(text, "hello")).toEqual(["hello", "hello"]);
  });

  it("is case-insensitive by default", () => {
    const text = "Hello HELLO hello";
    expect(starts(text, "hello")).toEqual([0, 6, 12]);
  });

  it("respects caseSensitive when asked", () => {
    expect(starts("Hello HELLO hello", "hello", { caseSensitive: true })).toEqual([12]);
  });

  it("reports offsets into the original string for Arabic", () => {
    const text = "مرحبا بالعالم";
    const matches = findAll(text, "بالعالم");
    expect(matches).toHaveLength(1);
    expect(matches[0].start).toBe(6);
    expect(matches[0].end).toBe(13);
    expect(text.slice(matches[0].start, matches[0].end)).toBe("بالعالم");
  });

  it("finds Arabic in the middle of a longer line", () => {
    const text = "ملاحظة: اكتب هنا ثم اكتب مرة أخرى";
    expect(slices(text, "اكتب")).toEqual(["اكتب", "اكتب"]);
  });

  it("treats a query with diacritics as a different query from one without", () => {
    const withDiacritics = "مَرْحَبًا بك";
    expect(findAll(withDiacritics, "مرحبا")).toHaveLength(0);
    expect(slices(withDiacritics, "مَرْحَبًا")).toEqual(["مَرْحَبًا"]);
  });

  it("reports offsets in code units across emoji, so slice is exact", () => {
    const text = "a😀b😀c";
    expect(starts(text, "b")).toEqual([3]);
    const faces = findAll(text, "😀");
    expect(faces.map((m) => m.start)).toEqual([1, 4]);
    expect(faces.map((m) => text.slice(m.start, m.end))).toEqual(["😀", "😀"]);
  });

  it("does not match a precomposed letter against a base letter plus a combining mark", () => {
    const decomposed = "cafe\u0301 au lait";
    expect(findAll(decomposed, "café")).toHaveLength(0);
    expect(starts(decomposed, "cafe")).toEqual([0]);
  });

  it("handles a mixed-direction line without shifting offsets", () => {
    const text = "note: ملاحظة then english";
    const arabic = findAll(text, "ملاحظة");
    const english = findAll(text, "english");
    expect(text.slice(arabic[0].start, arabic[0].end)).toBe("ملاحظة");
    expect(text.slice(english[0].start, english[0].end)).toBe("english");
  });

  it("returns non-overlapping matches", () => {
    expect(starts("aaaa", "aa")).toEqual([0, 2]);
    expect(starts("abababa", "aba")).toEqual([0, 4]);
  });

  it("returns nothing for an empty query", () => {
    expect(findAll("anything", "")).toEqual([]);
    expect(countMatches("anything", "")).toBe(0);
  });

  it("returns nothing when the text does not contain the query", () => {
    expect(findAll("hello", "world")).toEqual([]);
  });
});

describe("literal queries", () => {
  it("does not treat a dot as any character", () => {
    expect(starts("a.b axb", "a.b")).toEqual([0]);
  });

  it("does not treat parentheses or a dollar as a group or an anchor", () => {
    expect(slices("f(x) and $1 here", "(")).toEqual(["("]);
    expect(starts("f(x) and $1 here", "$1")).toEqual([9]);
    expect(findAll("abc", "(a)")).toHaveLength(0);
  });

  it("escapes every character that is special in a regular expression", () => {
    const specials = ".*+?^${}()|[]\\";
    for (const ch of specials) expect(escapeForRegExp(ch)).toBe(`\\${ch}`);
    expect(escapeForRegExp("plain text")).toBe("plain text");
  });

  it("finds a query that is itself a regex-looking string", () => {
    const text = "use ^\\d+$ to match digits";
    expect(slices(text, "^\\d+$")).toEqual(["^\\d+$"]);
  });
});

describe("wholeWord", () => {
  it("skips a match glued to letters", () => {
    expect(starts("cat concat cat.", "cat", { wholeWord: true })).toEqual([0, 11]);
  });

  it("skips a match glued to digits or an underscore", () => {
    expect(starts("cat cat1 cat_x", "cat", { wholeWord: true })).toEqual([0]);
  });

  it("works for Arabic", () => {
    expect(starts("و كتاب هنا", "كتاب", { wholeWord: true })).toEqual([2]);
    expect(starts("والكتاب هنا", "كتاب", { wholeWord: true })).toEqual([]);
  });

  it("offers a literal query as a whole word without changing the match text", () => {
    const text = "a.b axb";
    expect(slices(text, "a.b", { wholeWord: true })).toEqual(["a.b"]);
  });
});

describe("limit", () => {
  it("stops at the limit", () => {
    expect(findAll("aaaa", "a", { limit: 2 })).toHaveLength(2);
    expect(countMatches("aaaa", "a", { limit: 2 })).toBe(2);
  });

  it("returns nothing for a limit of zero or less", () => {
    expect(findAll("aaaa", "a", { limit: 0 })).toEqual([]);
    expect(findAll("aaaa", "a", { limit: -1 })).toEqual([]);
  });

  it("defaults to ten thousand matches", () => {
    const text = "a".repeat(10_050);
    expect(findAll(text, "a")).toHaveLength(10_000);
  });
});

describe("nextMatchIndex", () => {
  const matches = findAll("one two one two one", "one");

  it("finds the match at or after the caret", () => {
    expect(nextMatchIndex(matches, 0)).toBe(0);
    expect(nextMatchIndex(matches, 1)).toBe(1);
    expect(nextMatchIndex(matches, 8)).toBe(1);
    expect(nextMatchIndex(matches, 9)).toBe(2);
  });

  it("wraps to the first match after the last one", () => {
    expect(nextMatchIndex(matches, 19)).toBe(0);
    expect(nextMatchIndex(matches, 10_000)).toBe(0);
  });

  it("returns -1 when there is nothing to find", () => {
    expect(nextMatchIndex([], 0)).toBe(-1);
  });
});

describe("cost on a large note", () => {
  it("scans a two megabyte note well inside a keystroke", () => {
    const line = "lorem ipsum dolor sit amet, consectetur adipiscing elit. ";
    const text = line.repeat(Math.ceil(2_000_000 / line.length)) + "needle";
    const started = performance.now();
    const matches = findAll(text, "needle");
    const elapsed = performance.now() - started;
    expect(matches).toHaveLength(1);
    expect(text.slice(matches[0].start, matches[0].end)).toBe("needle");
    // Measured, not asserted at a tight bound: the point is that one keystroke of a 2 MB note stays in
    // the milliseconds. The recorded figure is in the frontend map's appendix.
    expect(elapsed).toBeLessThan(1500);
  });
});
