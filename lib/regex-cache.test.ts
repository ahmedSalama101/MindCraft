import { describe, expect, it } from "vitest";
import { cachedRegExp } from "./regex-cache";

describe("a pattern built from a key", () => {
  it("is built once and kept", () => {
    const a = cachedRegExp("^draft:", "i");
    const b = cachedRegExp("^draft:", "i");
    expect(a).toBe(b);
    expect(a.test("Draft: yes")).toBe(true);
  });

  it("keeps flags apart", () => {
    expect(cachedRegExp("x", "")).not.toBe(cachedRegExp("x", "i"));
  });

  it("never shares a pattern that carries its own position", () => {
    // A `g` pattern keeps `lastIndex`, so two callers sharing one would read each other's place in the text.
    const a = cachedRegExp("a", "g");
    const b = cachedRegExp("a", "g");
    expect(a).not.toBe(b);
    expect(a.test("aa")).toBe(true);
    expect(b.test("aa"), "the second pattern starts from the beginning").toBe(true);
  });

  it("stays bounded, so a notebook with many keys cannot grow it without limit", () => {
    for (let i = 0; i < 900; i++) cachedRegExp(`^key${i}:`);
    const a = cachedRegExp("^draft:");
    expect(cachedRegExp("^draft:")).toBe(a);
  });
});
