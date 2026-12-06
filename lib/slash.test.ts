import { describe, expect, it } from "vitest";
import { SLASH_ITEMS, applyHeading, applySlash, slashAt, slashItems } from "./slash";

const heading = SLASH_ITEMS.find((i) => i.id === "heading")!;
const task = SLASH_ITEMS.find((i) => i.id === "task")!;
const code = SLASH_ITEMS.find((i) => i.id === "code")!;
const link = SLASH_ITEMS.find((i) => i.id === "link")!;
const bold = SLASH_ITEMS.find((i) => i.id === "bold")!;

describe("when the slash menu is open", () => {
  it("opens on a slash at the start of a line", () => {
    expect(slashAt("/", 1)).toEqual({ start: 0, query: "" });
    expect(slashAt("text\n/head", 10)).toEqual({ start: 5, query: "head" });
  });

  it("stays shut inside a sentence, where a slash is a date, a fraction or a path", () => {
    expect(slashAt("12/12/2026", 10)).toBeNull();
    expect(slashAt("and/or", 7)).toBeNull();
    expect(slashAt("  /indented", 11)).toBeNull();
  });

  it("shuts again on a second slash, so typing a path is not swallowed", () => {
    expect(slashAt("//", 2)).toBeNull();
    expect(slashAt("/a/b", 4)).toBeNull();
  });
});

describe("which commands a query offers", () => {
  it("offers everything for a bare slash, in one stable order", () => {
    expect(slashItems("").map((i) => i.id)).toEqual(SLASH_ITEMS.map((i) => i.id));
  });

  it("filters on the label and on the words people actually type", () => {
    // All six heading levels are offered now, so `/head` lists them in order from h1 down. The two the
    // menu used to carry are still the ones called "Heading" and "Subheading".
    expect(slashItems("head").map((i) => i.id)).toEqual(["title", "heading", "subheading", "h4", "h5", "h6"]);
    expect(slashItems("todo").map((i) => i.id)).toEqual(["task"]);
    expect(slashItems("ul").map((i) => i.id)).toEqual(["bullet"]);
    expect(slashItems("zzz")).toEqual([]);
  });
});

describe("what choosing a command does to the text", () => {
  it("replaces the query with a line prefix, not with itself plus the prefix", () => {
    // `/head` then Heading must leave `## `, not `## /head`.
    const text = "a\n/head";
    const result = applySlash(text, 7, slashAt(text, 7)!, heading);
    expect(result.text).toBe("a\n## ");
    expect(result.caret).toBe(5);
  });

  it("leaves the rest of the note alone", () => {
    const text = "/task\nbelow";
    const result = applySlash(text, 5, slashAt(text, 5)!, task);
    expect(result.text).toBe("- [ ] \nbelow");
    expect(result.caret).toBe(6);
  });

  it("puts the caret inside a block, so the person types where they meant to", () => {
    const text = "/code";
    const result = applySlash(text, 5, slashAt(text, 5)!, code);
    expect(result.text).toBe("```\n\n```");
    // Between the fences, on the blank line.
    expect(result.text.slice(0, result.caret)).toBe("```\n");
  });

  it("selects the placeholder, so the next character replaces it", () => {
    // Choosing Bold used to leave the literal word "bold" behind with the caret after it.
    const text = "/bold";
    const result = applySlash(text, 5, slashAt(text, 5)!, bold);
    expect(result.text).toBe("**bold**");
    expect(result.text.slice(result.caret, result.caretEnd)).toBe("bold");
  });

  it("wraps with the caret between the brackets", () => {
    const text = "/link";
    const result = applySlash(text, 5, slashAt(text, 5)!, link);
    expect(result.text).toBe("[[]]");
    expect(result.caret).toBe(2);
  });
});

describe("the inserts that already rendered but could not be inserted", () => {
  const byId = (id: string) => SLASH_ITEMS.find((i) => i.id === id)!;
  const insert = (id: string, text = "/") => applySlash(text, text.length, slashAt(text, text.length)!, byId(id));

  it("offers every heading level markdown has", () => {
    expect(["title", "heading", "subheading", "h4", "h5", "h6"].map((id) => byId(id).insert)).toEqual([
      { kind: "line", prefix: "# " },
      { kind: "line", prefix: "## " },
      { kind: "line", prefix: "### " },
      { kind: "line", prefix: "#### " },
      { kind: "line", prefix: "##### " },
      { kind: "line", prefix: "###### " },
    ]);
  });

  it("writes a callout with the caret where the title goes", () => {
    const result = insert("callout");
    expect(result.text).toBe("> [!note] \n> ");
    // After the marker and its space, so the next character is the first letter of the title.
    expect(result.text.slice(0, result.caret)).toBe("> [!note] ");
  });

  it("wraps strikethrough, highlight, math, footnote, embed and block reference", () => {
    expect(insert("strike").text).toBe("~~strike~~");
    expect(insert("highlight").text).toBe("==highlight==");
    expect(insert("math").text).toBe("$x^2$");
    expect(insert("footnote").text).toBe("[^1]");
    expect(insert("embed").text).toBe("![[ ]]".replace(" ", ""));
    expect(insert("blockref").text).toBe("((id))");
  });

  it("puts a math block on its own lines with the caret inside it", () => {
    const result = insert("mathblock");
    expect(result.text).toBe("$$\n\n$$");
    expect(result.text.slice(0, result.caret)).toBe("$$\n");
  });

  it("leaves the image id where the caret is, because the id is what makes it render", () => {
    const result = insert("image");
    expect(result.text).toBe("![](attach:)");
    expect(result.text.slice(0, result.caret)).toBe("![](attach:");
  });

  it("keeps every id unique, since the menu is keyed by it", () => {
    expect(new Set(SLASH_ITEMS.map((i) => i.id)).size).toBe(SLASH_ITEMS.length);
  });
});

describe("choosing a heading from the toolbar's menu", () => {
  it("puts the marker on the caret's line, and nowhere else", () => {
    const out = applyHeading("first\nsecond\nthird", 9, 2);
    expect(out.text).toBe("first\n## second\nthird");
    expect(out.caret).toBe(12);
  });

  it("replaces a marker the line already has instead of stacking a second one", () => {
    const out = applyHeading("# Title", 7, 3);
    expect(out.text).toBe("### Title");
    expect(out.caret).toBe(9);
  });

  it("changes level six ways, each to its own marker", () => {
    for (let level = 1; level <= 6; level += 1) {
      expect(applyHeading("## Title", 8, level).text).toBe(`${"#".repeat(level)} Title`);
    }
  });

  it("keeps a caret that sat at the line start after the marker, not inside it", () => {
    expect(applyHeading("Title", 0, 2)).toEqual({ text: "## Title", caret: 3 });
  });

  it("keeps a caret further into the line on the same character", () => {
    expect(applyHeading("### Ti tle", 8, 1)).toEqual({ text: "# Ti tle", caret: 6 });
  });

  it("clamps a level the renderer cannot draw, so nothing writes seven hashes", () => {
    expect(applyHeading("x", 0, 9).text).toBe("###### x");
    expect(applyHeading("x", 0, 0).text).toBe("# x");
  });

  it("leaves a line that only looks like a heading alone, and every other line with it", () => {
    expect(applyHeading("#hashtag\nbody", 3, 2).text).toBe("## #hashtag\nbody");
    expect(applyHeading("body\n\n# Head", 0, 4).text).toBe("#### body\n\n# Head");
  });
});
