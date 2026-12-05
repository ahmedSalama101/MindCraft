import { describe, expect, it } from "vitest";
import { FIXTURES } from "./fixtures";
import { parseMarkdown } from "./parse";
import { serializeMarkdown } from "./serialize";
import type { Document } from "./types";

const count = (s: string, re: RegExp) => (s.match(re) ?? []).length;

/** What a person would notice going missing. Each one is counted before and after the round trip, and
 *  a failure names the element that was lost rather than saying the strings differ. */
const inventory = (s: string) => ({
  headings: count(s, /^#{1,6} /gm),
  tableRows: count(s, /^\|/gm),
  wikiLinks: count(s, /\[\[[^\]]+\]\]/g),
  tasks: count(s, /- \[[ xX]\] /g),
  tags: count(s, /(^|\s)#[\p{L}\p{N}_/-]+/gu),
  images: count(s, /!\[[^\]]*\]\([^)]*\)/g),
  codeFences: count(s, /^(```|~~~)/gm),
  arabicCharacters: count(s, /[\u0600-\u06FF]/g),
  listItems: count(s, /^\s*(?:[-*+]|\d+[.)]) /gm),
});

describe("round trip through the document model", () => {
  for (const fx of FIXTURES) {
    it(`returns the same bytes for: ${fx.name}`, () => {
      const doc = parseMarkdown(fx.markdown);
      expect(serializeMarkdown(doc)).toBe(fx.markdown);
    });

    it(`rebuilds the same bytes from structure for: ${fx.name}`, () => {
      const doc = parseMarkdown(fx.markdown);
      expect(serializeMarkdown(doc, { from: "structure" })).toBe(fx.markdown);
    });

    it(`loses no element in: ${fx.name}`, () => {
      const before = inventory(fx.markdown);
      const after = inventory(serializeMarkdown(parseMarkdown(fx.markdown)));
      for (const key of Object.keys(before) as (keyof typeof before)[]) {
        expect(after[key], `${fx.name}: ${key} lost in the round trip (${before[key]} before, ${after[key]} after)`).toBe(before[key]);
      }
    });
  }
});

describe("what the model understands", () => {
  const doc = (md: string) => parseMarkdown(md);

  it("gives every block a stable id, in order", () => {
    const d = doc("# a\n\nb\n\n- c\n");
    expect(d.blocks.map((b) => b.id)).toEqual(["blk-1", "blk-2", "blk-3"]);
    expect(new Set(d.blocks.map((b) => b.id)).size).toBe(3);
  });

  it("reads a table with its alignment and rows", () => {
    const [block] = doc("| a | b |\n| --- | ---: |\n| 1 | 2 |\n").blocks;
    expect(block.type).toBe("table");
    if (block.type !== "table") throw new Error("not a table");
    expect(block.header).toEqual(["a", "b"]);
    expect(block.align).toEqual([null, "right"]);
    expect(block.rows).toEqual([["1", "2"]]);
  });

  it("reads task state off list items", () => {
    const [block] = doc("- [ ] todo\n- [x] done\n").blocks;
    if (block.type !== "list") throw new Error("not a list");
    expect(block.items.map((i) => i.checked)).toEqual([false, true]);
    expect(block.ordered).toBe(false);
  });

  it("reads a fenced code block with its language and keeps the code verbatim", () => {
    const [block] = doc("```ts\nconst a = 1;\n```\n").blocks;
    if (block.type !== "code") throw new Error("not code");
    expect(block.lang).toBe("ts");
    expect(block.code).toBe("const a = 1;\n");
  });

  it("keeps Arabic text and its direction-sensitive characters intact", () => {
    const md = "نص عربي مع رقم 2026 وكلمة English.\n";
    const [block] = doc(md).blocks;
    if (block.type !== "paragraph") throw new Error("not a paragraph");
    expect(block.text).toBe("نص عربي مع رقم 2026 وكلمة English.");
    expect(serializeMarkdown(doc(md))).toBe(md);
  });

  it("keeps syntax it does not understand as a raw block instead of dropping it", () => {
    const md = "<div>\n  <span>x</span>\n</div>\n";
    const [block] = doc(md).blocks;
    expect(block.type).toBe("raw");
    expect(block.raw).toBe(md);
    expect(serializeMarkdown(doc(md))).toBe(md);
  });
});

describe("a failure never replaces the text", () => {
  it("returns the original source when a block cannot be rendered", () => {
    const md = "# عنوان\n\nنص\n";
    const doc = parseMarkdown(md);
    const broken: Document = { ...doc, blocks: [...doc.blocks, { id: "x", type: "heading", raw: "", lead: "", level: 9, text: "" }] };
    expect(serializeMarkdown(broken, { from: "structure" })).toBe(md);
  });

  it("still parses and returns the text when the parser is handed something it cannot model", () => {
    const md = "\u0000\ufeff weird \n\n- - -\n";
    expect(() => parseMarkdown(md)).not.toThrow();
    expect(serializeMarkdown(parseMarkdown(md))).toBe(md);
  });

  it("keeps an empty note empty", () => {
    expect(serializeMarkdown(parseMarkdown(""))).toBe("");
  });
});
