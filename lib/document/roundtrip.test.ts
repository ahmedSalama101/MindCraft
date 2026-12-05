import { describe, expect, it } from "vitest";
import { FIXTURES } from "./fixtures";
import { parseMarkdown } from "./parse";
import { reconcileDocument } from "./reconcile";
import { DocumentRenderError, serializeMarkdown, structureLosses } from "./serialize";
import type { Document, HeadingBlock } from "./types";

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
    it(`returns the same bytes: ${fx.name}`, () => {
      expect(serializeMarkdown(parseMarkdown(fx.markdown), { from: "raw" })).toBe(fx.markdown);
      expect(serializeMarkdown(parseMarkdown(fx.markdown))).toBe(fx.markdown);
    });

    it(`rebuilds the same bytes from structure: ${fx.name}`, () => {
      const doc = parseMarkdown(fx.markdown);
      expect(serializeMarkdown(doc, { from: "structure" })).toBe(fx.markdown);
    });

    it(`has the fidelity it claims: ${fx.name}`, () => {
      const doc = parseMarkdown(fx.markdown);
      const losses = structureLosses(doc);
      if (fx.lossless) {
        // an empty list here is what proves the structured fields carry the content: structure mode
        // had no need to fall back to a single block's source
        expect(losses, `${fx.name}: structure mode fell back for ${losses.join(", ")}`).toEqual([]);
      } else {
        expect(losses.length, `${fx.name}: expected structure mode to fall back`).toBeGreaterThan(0);
      }
    });

    it(`loses no element: ${fx.name}`, () => {
      const before = inventory(fx.markdown);
      const after = inventory(serializeMarkdown(parseMarkdown(fx.markdown)));
      for (const key of Object.keys(before) as (keyof typeof before)[]) {
        expect(after[key], `${fx.name}: ${key} lost in the round trip (${before[key]} before, ${after[key]} after)`).toBe(before[key]);
      }
    });
  }
});

describe("block identity", () => {
  it("derives the same ids from the same text, so a reload does not rename blocks", () => {
    const md = "# a\n\nb\n\n- c\n";
    const first = parseMarkdown(md).blocks.map((b) => b.id);
    const second = parseMarkdown(md).blocks.map((b) => b.id);
    expect(second).toEqual(first);
    expect(new Set(first).size).toBe(3);
  });

  it("numbers ids in document order from the counter, and leaves the counter after the last block", () => {
    const doc = parseMarkdown("# a\n\nb\n\n- c\n");
    expect(doc.blocks.map((b) => b.id)).toEqual(["b1", "b2", "b3"]);
    expect(doc.nextId).toBe(4);
  });

  it("keeps two identical blocks apart", () => {
    const ids = parseMarkdown("same\n\nsame\n").blocks.map((b) => b.id);
    expect(ids[0]).not.toBe(ids[1]);
    expect(new Set(ids).size).toBe(2);
  });

  it("keeps identity across an insert through reconcile, not through the parse", () => {
    // the parse is positional by design; ADR-0008 puts continuity in reconcileDocument, which the
    // reconcile tests cover case by case
    const before = parseMarkdown("# a\n\nb\n");
    const after = reconcileDocument(before, "inserted\n\n# a\n\nb\n");
    expect(after.blocks[1].id).toBe(before.blocks[0].id);
    expect(after.blocks[2].id).toBe(before.blocks[1].id);
    expect(after.blocks[0].id).not.toBe(before.blocks[0].id);
  });
});

describe("the structure is the source of truth for an edit", () => {
  const edited = (): Document => {
    const doc = parseMarkdown("# قديم\n\nنص\n");
    const heading = doc.blocks[0] as HeadingBlock;
    doc.blocks[0] = { ...heading, text: "جديد", edited: true };
    return doc;
  };

  it("writes the edited field out in the default mode", () => {
    expect(serializeMarkdown(edited())).toBe("# جديد\n\nنص\n");
  });

  it("writes the edited field out in structure mode", () => {
    expect(serializeMarkdown(edited(), { from: "structure" })).toBe("# جديد\n\nنص\n");
  });

  it("leaves the edit out when the caller asks for the raw projection", () => {
    expect(serializeMarkdown(edited(), { from: "raw" })).toBe("# قديم\n\nنص\n");
  });

  it("does not report an edited block as a fidelity loss", () => {
    expect(structureLosses(edited())).toEqual([]);
  });

  it("refuses to write an edited block it cannot render instead of dropping the edit", () => {
    const doc = parseMarkdown("# عنوان\n\nنص\n");
    const heading = doc.blocks[0] as HeadingBlock;
    doc.blocks[0] = { ...heading, level: 9, edited: true };
    expect(() => serializeMarkdown(doc)).toThrow(DocumentRenderError);
  });
});

describe("what the model understands", () => {
  const doc = (md: string) => parseMarkdown(md);

  it("reads a table with its alignment and rows", () => {
    const [block] = doc("| a | b |\n| --- | ---: |\n| 1 | 2 |\n").blocks;
    if (block.type !== "table") throw new Error("not a table");
    expect(block.header).toEqual(["a", "b"]);
    expect(block.align).toEqual([null, "right"]);
    expect(block.rows).toEqual([["1", "2"]]);
    expect(block.outerPipes).toBe(true);
  });

  it("keeps an escaped pipe inside its cell", () => {
    const [block] = doc("| a | b |\n| --- | --- |\n| x \\| y | z |\n").blocks;
    if (block.type !== "table") throw new Error("not a table");
    expect(block.rows).toEqual([["x \\| y", "z"]]);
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
    expect(block.close).toBe("```");
  });

  it("records an unclosed fence as unclosed", () => {
    const [block] = doc("```sh\necho hi\n").blocks;
    if (block.type !== "code") throw new Error("not code");
    expect(block.close).toBe("");
  });

  it("keeps the closing hashes of a heading", () => {
    const [block] = doc("## Done ##\n").blocks;
    if (block.type !== "heading") throw new Error("not a heading");
    expect(block.text).toBe("Done");
    expect(block.closing).toBe(" ##");
  });

  it("does not eat a trailing hash that is part of the heading text", () => {
    const [block] = doc("# C#\n").blocks;
    if (block.type !== "heading") throw new Error("not a heading");
    expect(block.text).toBe("C#");
    expect(serializeMarkdown(doc("# C#\n"), { from: "structure" })).toBe("# C#\n");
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
    const broken: Document = {
      ...doc,
      blocks: [...doc.blocks, { id: "x", type: "heading", raw: "", lead: "", level: 9, text: "", style: "atx", gap: " ", closing: "", underline: "" }],
    };
    expect(serializeMarkdown(broken, { from: "structure" })).toBe(md);
    expect(structureLosses(broken)).toEqual(["x"]);
  });

  it("keeps the whole input as one raw block when the parser itself fails", () => {
    const md = "# عنوان\n\nنص\n";
    const doc = parseMarkdown(md, () => {
      throw new Error("boom");
    });
    expect(doc.blocks).toHaveLength(1);
    expect(doc.blocks[0].type).toBe("raw");
    expect(doc.blocks[0].raw).toBe(md);
    expect(serializeMarkdown(doc)).toBe(md);
    expect(serializeMarkdown(doc, { from: "structure" })).toBe(md);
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
