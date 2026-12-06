import { describe, expect, it } from "vitest";
import { blocksOf, MAX_BLOCKS, UNSPLIT } from "./blocks";
import { MAX_BRACKETS_PER_PARSE, lexBlocks } from "./markdown";

/**
 * The block split is the seam live preview splices text through: the active block's textarea holds
 * `content.slice(start, end)`, and an edit is spliced back at `start`. A boundary that is off by one
 * duplicates or drops a character at the seam, and nothing on screen says which block is wrong. So the
 * property is checked over a corpus rather than by reading the scan: every character in exactly one block,
 * ranges contiguous and ascending, concatenation equal to the input.
 */
const CORPUS: { name: string; text: string }[] = [
  { name: "plain prose", text: "First line.\n\nSecond paragraph with two  spaces.\n\nThird." },
  { name: "one line, no trailing newline", text: "Just one line." },
  { name: "headings and rules", text: "# Title\n\n## Section\n\ntext\n\n---\n\nmore" },
  { name: "a fenced block with a blank line inside", text: "before\n\n```js\nconst a = 1;\n\nconst b = 2;\n```\n\nafter" },
  { name: "a table", text: "| a | b |\n| - | - |\n| 1 | 2 |\n\nbelow" },
  { name: "nested lists", text: "- one\n  - two\n    - three\n- four\n\n1. first\n2. second" },
  { name: "task list", text: "- [ ] open\n- [x] done\n\nafter" },
  { name: "a blockquote", text: "> quoted\n> still quoted\n\nafter" },
  { name: "a note that is only a fence", text: "```\nonly code\n```" },
  { name: "a fence with no closing marker", text: "```js\nstill open" },
  { name: "CRLF line endings", text: "one\r\n\r\ntwo\r\n\r\n- three\r\n" },
  { name: "CRLF with a fence", text: "before\r\n\r\n```js\r\nconst a = 1;\r\n\r\nconst b = 2;\r\n```\r\n\r\nafter" },
  { name: "old-Mac CR line endings", text: "one\rtwo\r\rthree" },
  { name: "display math", text: "before\n\n$$\nE=mc^2\n$$\n\nafter" },
  { name: "Arabic with embedded Latin and digits", text: "مرحبا بالعالم 123 and English\n\nسطر ثانٍ مع 42 رقمًا" },
  { name: "a wikilink and a transclusion", text: "See [[Ideas]] here.\n\n![[attach:abc123]]\n\n- [[Reading list|books]]" },
  { name: "leading and trailing whitespace", text: "\n\n  indented start\n\nend  \n\n" },
  { name: "a single 200,000-character paragraph", text: "a".repeat(200_000) },
];

describe("blocksOf", () => {
  for (const { name, text } of CORPUS) {
    it(`covers every character exactly once: ${name}`, () => {
      const blocks = blocksOf(text);
      let at = 0;
      for (const b of blocks) {
        expect(b.start, `block starts where the last one ended (${name})`).toBe(at);
        expect(b.end).toBeGreaterThan(b.start);
        expect(b.end).toBeLessThanOrEqual(text.length);
        expect(b.kind).toBeTruthy();
        at = b.end;
      }
      expect(at, `the last block ends at the end of the note (${name})`).toBe(text.length);
      expect(blocks.map((b) => text.slice(b.start, b.end)).join("")).toBe(text);
      // Tiling is guaranteed by construction, so on its own it proves only that no character was dropped.
      // These two say the boundaries are the parser's: one block per token, and each block's text is that
      // token's raw (compared on the normalised copy, because the lexer normalises line endings).
      const raws = lexBlocks(text.replace(/\r\n?/g, "\n")).map((t) => t.raw ?? "").filter((r) => r.length > 0);
      expect(blocks.length, `one block per token (${name})`).toBe(raws.length);
      blocks.forEach((b, i) => {
        expect(text.slice(b.start, b.end).replace(/\r\n?/g, "\n"), `block ${i} is its token's raw (${name})`).toBe(raws[i]);
      });
    });
  }

  it("an empty note has no blocks", () => {
    expect(blocksOf("")).toEqual([]);
  });

  it("a fence is one block, blank line inside and all", () => {
    const text = "before\n\n```js\nconst a = 1;\n\nconst b = 2;\n```\n\nafter";
    const fence = blocksOf(text).find((b) => text.slice(b.start, b.end).startsWith("```"));
    expect(fence?.kind).toBe("code");
    expect(text.slice(fence!.start, fence!.end)).toBe("```js\nconst a = 1;\n\nconst b = 2;\n```");
  });

  it("an embed alone in its paragraph is one block", () => {
    // What transclusion (B) can rely on: an embed on its own is a block of its own. An embed sharing a
    // paragraph with text is not - "![[Note]] more" is one paragraph block - and transclusion will render
    // inline inside that block rather than replacing it.
    const text = "![[attach:abc123]]\n\ntext after";
    const first = blocksOf(text)[0];
    expect(text.slice(first.start, first.end)).toBe("![[attach:abc123]]");
  });

  it("a note of blank lines still has blocks covering it", () => {
    const text = "\n\n\n";
    const blocks = blocksOf(text);
    expect(blocks.map((b) => text.slice(b.start, b.end)).join("")).toBe(text);
  });
});

describe("blocksOf on a note it cannot split", () => {
  it("a note with more brackets than one parse may see is one block", () => {
    // The lexer has the same cliff the renderer has: measured in this repo, 5,000 "[" costs ~108 ms and
    // 20,000 costs ~1.4 s, and this runs on open and on every caret move. Past the renderer's own reviewed
    // cap, the honest answer is one block: no boundaries, nothing to be wrong about.
    const text = "[".repeat(MAX_BRACKETS_PER_PARSE + 1) + "x";
    const blocks = blocksOf(text);
    expect(blocks).toHaveLength(1);
    expect(blocks[0]).toEqual({ start: 0, end: text.length, kind: UNSPLIT });
  });

  it("a note with more blank-line separators than the cap allows is refused before it is lexed", () => {
    const text = "para\n\n".repeat(MAX_BLOCKS + 1);
    const started = performance.now();
    const blocks = blocksOf(text);
    expect(blocks).toHaveLength(1);
    expect(blocks[0]).toEqual({ start: 0, end: text.length, kind: UNSPLIT });
    // The point of the pre-check: the cost the cap exists to bound must not be paid and then thrown away.
    expect(performance.now() - started).toBeLessThan(20);
  });

  it("the fallback still tiles the note", () => {
    const text = "[".repeat(MAX_BRACKETS_PER_PARSE + 1);
    const blocks = blocksOf(text);
    expect(blocks.map((b) => text.slice(b.start, b.end)).join("")).toBe(text);
  });
});
