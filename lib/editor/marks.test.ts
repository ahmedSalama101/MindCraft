import { describe, expect, it } from "vitest";
import { marksAt } from "./marks";

describe("the marks at the caret", () => {
  it("sees bold and italic where the decorations see them", () => {
    const text = "a **bold** and *italic* line\n";
    expect(marksAt(text, 6).bold).toBe(true);
    expect(marksAt(text, 6).italic).toBe(false);
    expect(marksAt(text, 19).italic).toBe(true);
  });

  it("sees a heading and its level", () => {
    expect(marksAt("## Title\n", 5).heading).toBe(2);
    expect(marksAt("plain\n", 2).heading).toBe(0);
  });

  it("sees the shape of the line: quote, bullet, numbered, task", () => {
    expect(marksAt("> quoted\n", 4).quote).toBe(true);
    expect(marksAt("- item\n", 3).bullet).toBe(true);
    expect(marksAt("1. first\n", 4).ordered).toBe(true);
    expect(marksAt("- [ ] todo\n", 7).task).toBe(true);
    expect(marksAt("- [x] done\n", 7).task).toBe(true);
  });

  it("sees strike and inline code", () => {
    expect(marksAt("a ~~gone~~ b\n", 5).strike).toBe(true);
    expect(marksAt("a `code` b\n", 4).code).toBe(true);
  });

  it("sees a link and a wikilink", () => {
    expect(marksAt("a [label](target) b\n", 5).link).toBe(true);
    expect(marksAt("a [[Note]] b\n", 5).link).toBe(true);
  });

  it("says nothing is on in plain text", () => {
    expect(marksAt("just words\n", 4)).toEqual({
      bold: false, italic: false, strike: false, code: false, link: false,
      heading: 0, quote: false, bullet: false, ordered: false, task: false,
    });
  });

  it("does not decorate inside a fence", () => {
    expect(marksAt("```\n**not bold**\n```\n", 9).bold).toBe(false);
  });
});
