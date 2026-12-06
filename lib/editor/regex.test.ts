import { describe, expect, it } from "vitest";
import {
  compileRegex, expandReplacement, regexMatches, replaceWithRegex, RISKY_PATTERN_MESSAGE,
} from "./regex";

const opts = { caseSensitive: true, wholeWord: false };

describe("compileRegex", () => {
  it("reports an invalid pattern instead of throwing", () => {
    // Red first: an invalid pattern has to come back as a reason a bar can show, not an exception that
    // takes the render down with it.
    const out = compileRegex("a(", opts);
    expect(out.ok).toBe(false);
    if (out.ok) return;
    expect(out.error).toMatch(/invalid|unterminated|group/i);
  });

  it("compiles a valid pattern with the unicode flag so offsets are code points", () => {
    const out = compileRegex("\\p{L}+", opts);
    expect(out.ok).toBe(true);
    if (!out.ok) return;
    expect(out.re.flags).toContain("u");
  });

  it("adds the case-insensitive flag only when case sensitivity is off", () => {
    const sensitive = compileRegex("a", { caseSensitive: true, wholeWord: false });
    const loose = compileRegex("a", { caseSensitive: false, wholeWord: false });
    if (!sensitive.ok || !loose.ok) throw new Error("expected both to compile");
    expect(sensitive.re.flags).not.toContain("i");
    expect(loose.re.flags).toContain("i");
  });

  it("refuses a pattern that can backtrack catastrophically, before running it", () => {
    // Red first. A nested quantifier like (a+)+ is the shape that freezes a tab, and no time budget can
    // interrupt a single exec call, so the pattern is refused rather than run with a stopwatch.
    const out = compileRegex("(a+)+$", opts);
    expect(out.ok).toBe(false);
    if (out.ok) return;
    expect(out.error).toBe(RISKY_PATTERN_MESSAGE);
  });

  it("allows a pattern that looks nested but has no quantifier inside the group", () => {
    expect(compileRegex("(ab)+", opts).ok).toBe(true);
    expect(compileRegex("(?:a|b)+", opts).ok).toBe(true);
  });
});

describe("regexMatches", () => {
  it("finds every match with its groups and exact offsets", () => {
    const out = regexMatches("2026-12-06 and 2027-01-02", "(\\d{4})-(\\d{2})", opts);
    if (!out.ok) throw new Error(out.error);
    expect(out.matches.map((m) => m.text)).toEqual(["2026-12", "2027-01"]);
    expect(out.matches[0].groups).toEqual(["2026", "12"]);
    expect(out.matches[0].start).toBe(0);
  });

  it("returns a reason for an invalid pattern rather than an empty match list", () => {
    const out = regexMatches("abc", "a(", opts);
    expect(out.ok).toBe(false);
  });

  it("stops on the time budget and says so", () => {
    // A zero budget is the deterministic version of "this pass ran out of time": the first check fails
    // and the caller is told, instead of the loop running to its limit and looking like a real answer.
    const out = regexMatches("aaaa bbbb", "a", { ...opts, budgetMs: 0 });
    if (!out.ok) throw new Error(out.error);
    expect(out.truncated).toBe("time");
  });

  it("stops at the match limit and says so", () => {
    const out = regexMatches("aaaaaaaaaa", "a", { ...opts, limit: 3 });
    if (!out.ok) throw new Error(out.error);
    expect(out.matches).toHaveLength(3);
    expect(out.truncated).toBe("limit");
  });

  it("does not split a grapheme cluster: a match inside a combining mark is skipped, not applied", () => {
    // "e" + combining acute is one grapheme in two code units. A pattern that matches only the base
    // letter would cut the accent off the letter, which changes the text a reader sees.
    const text = "e\u0301te"; // é (two code units) then "te": the standalone e is at offset 3
    const out = regexMatches(text, "e", opts);
    if (!out.ok) throw new Error(out.error);
    expect(out.matches.map((m) => m.text)).toEqual(["e"]);
    expect(out.matches[0].start).toBe(3);
    expect(out.skipped).toBe(1);
  });
});

describe("expandReplacement", () => {
  it("expands $1 and $2 from the capture groups", () => {
    const out = regexMatches("2026-12", "(\\d{4})-(\\d{2})", opts);
    if (!out.ok) throw new Error(out.error);
    expect(expandReplacement("$2/$1", out.matches[0])).toBe("12/2026");
  });

  it("turns $$ into one literal dollar", () => {
    const out = regexMatches("x", "x", opts);
    if (!out.ok) throw new Error(out.error);
    expect(expandReplacement("$$5", out.matches[0])).toBe("$5");
  });

  it("leaves a group reference that does not exist as typed", () => {
    const out = regexMatches("x", "(x)", opts);
    if (!out.ok) throw new Error(out.error);
    expect(expandReplacement("$1$9", out.matches[0])).toBe("x$9");
  });

  it("expands $& to the whole match", () => {
    const out = regexMatches("abc", "b", opts);
    if (!out.ok) throw new Error(out.error);
    expect(expandReplacement("[$&]", out.matches[0])).toBe("[b]");
  });
});

describe("replaceWithRegex", () => {
  it("replaces every match and reports the count", () => {
    const out = replaceWithRegex("a1 b2", "([a-z])(\\d)", "$2$1", opts);
    if (!out.ok) throw new Error(out.error);
    expect(out.text).toBe("1a 2b");
    expect(out.count).toBe(2);
  });

  it("keeps Arabic text in order and does not reorder around a match", () => {
    // Arabic-Indic digits are not \d, so the pattern asks for any Unicode number.
    const out = replaceWithRegex("قبل ١٢٣ بعد", "(\\p{N}+)", "[$1]", opts);
    if (!out.ok) throw new Error(out.error);
    expect(out.text).toBe("قبل [١٢٣] بعد");
  });

  it("returns the text untouched when nothing matches", () => {
    const out = replaceWithRegex("abc", "z", "$1", opts);
    if (!out.ok) throw new Error(out.error);
    expect(out.text).toBe("abc");
    expect(out.count).toBe(0);
  });

  it("refuses to replace when the pattern is invalid", () => {
    const out = replaceWithRegex("abc", "(", "x", opts);
    expect(out.ok).toBe(false);
  });
});
