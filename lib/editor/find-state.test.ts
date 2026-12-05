import { describe, expect, it } from "vitest";
import {
  caretFor, closeFind, currentOf, initialFind, matchesOf, openFind, seedQuery, step, summary,
  toggleCase, toggleWholeWord, withQuery, withReplacement, type FindState,
} from "./find-state";

const text = "one two one two one";

const open = (query: string, over: Partial<FindState> = {}): FindState => ({ ...withQuery(openFind(initialFind), query), ...over });

describe("opening and closing", () => {
  it("starts closed with no query", () => {
    expect(initialFind).toMatchObject({ open: false, query: "", current: 0 });
    expect(matchesOf(initialFind, text)).toEqual([]);
  });

  it("opens with a query and closes without losing it", () => {
    const opened = openFind(initialFind, "one");
    expect(opened.open).toBe(true);
    const closed = closeFind(opened);
    expect(closed.open).toBe(false);
    expect(closed.query).toBe("one");
  });

  it("reopens on the last query when none is given", () => {
    const opened = openFind(closeFind(open("two")), "");
    expect(opened.query).toBe("two");
  });

  it("finds nothing while closed, even with a query", () => {
    expect(matchesOf(closeFind(open("one")), text)).toEqual([]);
  });
});

describe("changing the query", () => {
  it("goes back to the first match", () => {
    const stepped = step(step(open("one"), text, 1), text, 1);
    expect(summary(stepped, text)).toBe("3 of 3");
    expect(withQuery(stepped, "two").current).toBe(0);
  });

  it("toggles case sensitivity and starts over", () => {
    const state = step(open("ONE"), text, 1);
    expect(matchesOf(state, text)).toHaveLength(3);
    const sensitive = toggleCase(state);
    expect(sensitive.caseSensitive).toBe(true);
    expect(sensitive.current).toBe(0);
    expect(matchesOf(sensitive, text)).toHaveLength(0);
  });

  it("toggles whole word and starts over", () => {
    const state = open("one", { current: 2 });
    expect(matchesOf(toggleWholeWord(state), "one alone another one")).toHaveLength(2);
  });

  it("keeps the replacement text", () => {
    expect(withReplacement(open("one"), "1").replacement).toBe("1");
  });
});

describe("which match is current", () => {
  it("starts on the first one", () => {
    expect(summary(open("one"), text)).toBe("1 of 3");
    expect(currentOf(open("one"), text)).toMatchObject({ start: 0, end: 3 });
  });

  it("moves forward and wraps at the end", () => {
    let state = open("one");
    const seen: string[] = [];
    for (let i = 0; i < 4; i++) {
      seen.push(summary(state, text));
      state = step(state, text, 1);
    }
    expect(seen).toEqual(["1 of 3", "2 of 3", "3 of 3", "1 of 3"]);
  });

  it("moves back and wraps at the start", () => {
    const state = step(open("one"), text, -1);
    expect(summary(state, text)).toBe("3 of 3");
    expect(currentOf(state, text)).toMatchObject({ start: 16, end: 19 });
  });

  it("says 0 of 0 when nothing matches, and stays there", () => {
    const state = open("zzz");
    expect(summary(state, text)).toBe("0 of 0");
    expect(currentOf(state, text)).toBeNull();
    expect(step(state, text, 1).current).toBe(0);
  });

  it("shows nothing before a query is typed", () => {
    expect(summary(open(""), text)).toBe("");
  });

  it("clamps a stale index instead of showing no match", () => {
    const state = open("one", { current: 2 });
    expect(summary(state, "one only")).toBe("1 of 1");
    expect(currentOf(state, "one only")).toMatchObject({ start: 0 });
  });

  it("gives the caret the match bounds to select", () => {
    expect(caretFor(open("two"), text)).toEqual({ start: 4, end: 7 });
    expect(caretFor(open("zzz"), text)).toBeNull();
  });

  it("works on Arabic text", () => {
    const arabic = "ملاحظة: اكتب هنا ثم اكتب مرة أخرى";
    const state = open("اكتب");
    expect(summary(state, arabic)).toBe("1 of 2");
    const second = step(state, arabic, 1);
    const match = currentOf(second, arabic)!;
    expect(arabic.slice(match.start, match.end)).toBe("اكتب");
    expect(match.start).toBeGreaterThan(11);
  });
});

describe("seedQuery", () => {
  it("takes the selected text", () => {
    expect(seedQuery("hello world", 6, 11)).toBe("world");
  });

  it("takes only the first line of a selection", () => {
    expect(seedQuery("first line\nsecond", 0, 17)).toBe("first line");
  });

  it("is empty for a collapsed selection", () => {
    expect(seedQuery("hello", 3, 3)).toBe("");
  });

  it("caps a long selection", () => {
    expect(seedQuery("x".repeat(500), 0, 500)).toHaveLength(120);
  });
});
