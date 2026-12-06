import { describe, expect, it } from "vitest";
import { blocksOf, UNSPLIT } from "./blocks";
import { unitsOf, unitAt, unwrapList } from "./live";

const units = (content: string) => unitsOf(content, blocksOf(content));

/** The invariant that matters: the units tile the note in order, with no gap and no overlap, and joining
 *  them gives the note back. A unit is a render range, so a hole in it is a character nobody draws. */
function tiles(content: string, u: { start: number; end: number }[]) {
  let at = 0;
  for (const x of u) {
    expect(x.start).toBe(at);
    expect(x.end).toBeGreaterThan(x.start);
    at = x.end;
  }
  expect(at).toBe(content.length);
  expect(u.map((x) => content.slice(x.start, x.end)).join("")).toBe(content);
}

describe("units: what the live editor draws", () => {
  it("gives a paragraph, a heading and a fence one unit each", () => {
    const content = "intro\n\n# head\n\n```\ncode\n```\n";
    const u = units(content);
    tiles(content, u);
    expect(u.map((x) => x.kind)).toEqual(["paragraph", "space", "heading", "space", "code", "space"]);
  });

  it("cuts a list into its items, so a long list is not one textarea", () => {
    const content = "- one\n- two\n- three\n";
    const u = units(content);
    tiles(content, u);
    expect(u.filter((x) => x.wrapper)).toHaveLength(3);
    expect(content.slice(u[0].start, u[0].end)).toBe("- one\n");
    expect(content.slice(u[1].start, u[1].end)).toBe("- two\n");
    expect(u[0].first).toBe(true);
    expect(u[2].last).toBe(true);
  });

  it("keeps an indented block below a blank line inside the item above it", () => {
    const content = "- one\n\n  continued\n\n- two\n";
    const u = units(content);
    tiles(content, u);
    const items = u.filter((x) => x.wrapper);
    expect(items).toHaveLength(2);
    expect(content.slice(items[0].start, items[0].end)).toBe("- one\n\n  continued\n\n");
    expect(content.slice(items[1].start, items[1].end)).toBe("- two");
  });

  it("keeps a nested list inside its parent item rather than making it a unit", () => {
    const content = "- one\n  - deep\n  - deeper\n- two\n";
    const u = units(content);
    tiles(content, u);
    const items = u.filter((x) => x.wrapper);
    expect(items).toHaveLength(2);
    expect(content.slice(items[0].start, items[0].end)).toBe("- one\n  - deep\n  - deeper\n");
  });

  it("names an ordered list as one, and a task list as a bullet list", () => {
    expect(units("1. a\n2. b\n").filter((x) => x.wrapper)[0].wrapper).toBe("ol");
    expect(units("- [ ] a\n- [x] b\n").filter((x) => x.wrapper)[0].wrapper).toBe("ul");
  });

  it("leaves a one-item list as the block itself, with no wrapper to join", () => {
    const content = "- only\n";
    const u = units(content);
    tiles(content, u);
    expect(u.filter((x) => x.wrapper)).toHaveLength(0);
  });

  it("tiles a note that mixes every shape, in Arabic and in English", () => {
    const content =
      "# عنوان\n\nنص عربي مع English inside\n\n- بند أول\n- بند ثاني\n\n> quote\n\n| a | b |\n| - | - |\n| 1 | 2 |\n\n```js\nconst a = 1;\n```\n";
    const u = units(content);
    tiles(content, u);
  });

  it("tiles an empty note and a note that is only a fence", () => {
    for (const content of ["", "```\nx\n```", "   "]) {
      const u = units(content);
      if (content.length === 0) expect(u).toHaveLength(0);
      else tiles(content, u);
    }
  });

  it("draws a refused note as one unit, which is the fallback to a whole-note textarea", () => {
    const content = Array.from({ length: 200 }, (_, i) => `Paragraph ${i}\nsecond ${i}`).join("\n\n");
    const blocks = [{ start: 0, end: content.length, kind: UNSPLIT }];
    const u = unitsOf(content, blocks);
    expect(u).toHaveLength(1);
    expect(u[0].kind).toBe(UNSPLIT);
  });
});

describe("unitAt: where the caret lands", () => {
  const content = "one\n\n- a\n- b\n\nlast";
  const u = units(content);

  it("finds the unit a caret is in, including its last character", () => {
    const b = content.indexOf("- b");
    expect(unitAt(u, b)).toBe(unitAt(u, b + 2));
    expect(unitAt(u, b)).toBeGreaterThan(0);
  });

  it("gives the last unit to an offset at the end of the note, and the first to one before it", () => {
    expect(unitAt(u, content.length)).toBe(u.length - 1);
    expect(unitAt(u, 0)).toBe(0);
  });

  it("has nothing to give for a note with no units", () => {
    expect(unitAt([], 0)).toBe(-1);
  });
});

describe("unwrapList: joining items back into one list", () => {
  it("takes the wrapper off an item and says which list it was", () => {
    expect(unwrapList("<ul>\n<li>one</li>\n</ul>\n")).toEqual({ tag: "ul", inner: "\n<li>one</li>\n" });
    expect(unwrapList('<ol start="2">\n<li>two</li>\n</ol>')).toEqual({ tag: "ol", inner: "\n<li>two</li>\n" });
  });

  it("leaves anything that is not a list alone", () => {
    expect(unwrapList("<p>text</p>")).toEqual({ tag: null, inner: "<p>text</p>" });
  });
});
