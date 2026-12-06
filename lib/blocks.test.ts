import { describe, expect, it } from "vitest";
import { blocksOf, MAX_BLOCKS, MAX_BRACKETS, MAX_LINES, MAX_PLAIN_BRACKETS, UNSPLIT } from "./blocks";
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
      // These say the boundaries are the parser's: every token's raw is covered by a run of whole blocks, in
      // order, and no block's text ends with a line ending (that is the trailing-newline rule: the line
      // endings of a heading's raw are a space block of their own, not part of the heading's text).
      const norm = (v: string) => v.replace(/\r\n?/g, "\n");
      const raws = lexBlocks(norm(text)).map((t) => t.raw ?? "").filter((r) => r.length > 0);
      let cursor = 0;
      for (const raw of raws) {
        let covered = "";
        while (covered.length < raw.length && cursor < blocks.length) {
          covered += norm(text.slice(blocks[cursor].start, blocks[cursor].end));
          cursor++;
        }
        expect(covered, `a token's raw is covered by whole blocks (${name})`).toBe(raw);
      }
      expect(cursor, `no blocks left over (${name})`).toBe(blocks.length);
      for (const b of blocks) {
        const slice = norm(text.slice(b.start, b.end));
        if (/^\s*$/.test(slice)) continue;
        expect(slice.endsWith("\n"), `a block's text does not end with a line ending (${name})`).toBe(false);
      }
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

describe("the trailing-newline rule", () => {
  it("a heading's text carries no blank line; the line endings are a space block", () => {
    // `marked` gives a heading raw its separator ("# H\n\n") and a paragraph raw none ("text"). One rule
    // for both: the line endings belong to a space block, so a heading's textarea never holds a blank line.
    const text = "# H\n\ntext";
    const blocks = blocksOf(text);
    expect(text.slice(blocks[0].start, blocks[0].end)).toBe("# H");
    expect(blocks[0].kind).toBe("heading");
    expect(blocks[1].kind).toBe("space");
    expect(text.slice(blocks[1].start, blocks[1].end)).toBe("\n\n");
    expect(text.slice(blocks[2].start, blocks[2].end)).toBe("text");
  });

  it("no block's text ends with a line ending", () => {
    for (const text of ["# H\n\ntext", "- a\n", "- a\n\n- b\n", "> q\n\nafter\n", "| a |\n| - |\n| 1 |\n"]) {
      for (const b of blocksOf(text)) {
        const slice = text.slice(b.start, b.end);
        if (/^\s*$/.test(slice)) continue;
        expect(slice.endsWith("\n"), `no trailing line ending in ${JSON.stringify(text)}: ${JSON.stringify(slice)}`).toBe(false);
      }
    }
  });
});

describe("a raw the parser rewrote", () => {
  // The reviewer's minimal triggers: marked's list raw is "- a\n", which is not in the source, so the scan
  // gave up on the whole note and live preview silently died for these. Trimmed, it is found.
  for (const text of ["- a ", "text\n\n- a ", "- a\t"]) {
    it(`still splits: ${JSON.stringify(text)}`, () => {
      const blocks = blocksOf(text);
      expect(blocks.length, "more than one block, so the note was not refused").toBeGreaterThan(1);
      expect(blocks.map((b) => text.slice(b.start, b.end)).join("")).toBe(text);
      expect(blocks.some((b) => b.kind === UNSPLIT)).toBe(false);
    });
  }

  it("and the ones that were already fine stay fine", () => {
    for (const text of ["- a  ", "- a\n", "- a\n\n- b"]) {
      const blocks = blocksOf(text);
      expect(blocks.some((b) => b.kind === UNSPLIT), JSON.stringify(text)).toBe(false);
    }
  });
});

describe("the budgets are checked before the work they bound", () => {
  it("23 KB of list lines is refused without lexing it", () => {
    // Measured on the branch before this: 23 KB of "- a" lines is 116 ms of lexing, every one of them thrown
    // away, because a blank-line count cannot see a note that has no blank lines.
    const text = "- a\n".repeat(5_888).slice(0, 23 * 1024);
    const started = performance.now();
    const blocks = blocksOf(text);
    expect(blocks).toHaveLength(1);
    expect(blocks[0].kind).toBe(UNSPLIT);
    expect(performance.now() - started).toBeLessThan(20);
  });

  it("a fenced block full of blank lines is not refused", () => {
    // 2,014 characters, 2,000 blank lines inside one fence, 0.01 ms to lex here and 0.16 ms on the reviewer's machine, three tokens. A blank-line count
    // that does not skip fences refuses cheap input, which is the wrong refusal.
    const text = "```\n" + "\n".repeat(2000) + "```";
    const blocks = blocksOf(text);
    expect(blocks.some((b) => b.kind === UNSPLIT)).toBe(false);
    expect(blocks.map((b) => text.slice(b.start, b.end)).join("")).toBe(text);
  });

  it("the line budget allows one under and refuses one over, quickly", () => {
    const allowed = blocksOf("line\n".repeat(MAX_LINES));
    expect(allowed.some((b) => b.kind === UNSPLIT)).toBe(false);
    expect(allowed.length).toBeGreaterThan(1);
    const started = performance.now();
    const refused = blocksOf("line\n".repeat(MAX_LINES + 1));
    expect(refused).toHaveLength(1);
    expect(refused[0].kind).toBe(UNSPLIT);
    expect(performance.now() - started).toBeLessThan(20);
  });

  it("the bracket budget allows one under and refuses one over, quickly", () => {
    expect(blocksOf("[".repeat(MAX_BRACKETS) + "x").some((b) => b.kind === UNSPLIT)).toBe(false);
    const started = performance.now();
    const refused = blocksOf("[".repeat(MAX_BRACKETS + 1) + "x");
    expect(refused).toHaveLength(1);
    expect(refused[0].kind).toBe(UNSPLIT);
    expect(performance.now() - started).toBeLessThan(20);
  });

  it("a 1,200-line note and a note with 500 wiki links both keep their blocks", () => {
    // The two notes the review said a cap of 1,000 would have silently dropped: an ordinary long document,
    // and an index note full of wiki links, which is the idiom this app is for.
    expect(blocksOf("line\n".repeat(1_200)).some((b) => b.kind === UNSPLIT)).toBe(false);
    const index = Array.from({ length: 500 }, (_, i) => `- [[Note ${i}]]`).join("\n");
    const blocks = blocksOf(index);
    expect(blocks.some((b) => b.kind === UNSPLIT)).toBe(false);
    expect(blocks.map((b) => index.slice(b.start, b.end)).join("")).toBe(index);
  });
});

describe("the plain-bracket cap, which counts brackets that are not wiki links", () => {
  // The opener "](" was one example of the shape, not the shape: these three cost 70 to 74 ms on the
  // reviewer's machine and only one of them contains "](".
  for (const [name, line] of [["[a]", "[a]\n"], ["[a][b]", "[a][b]\n"], ["[a](b)", "[a](b)\n"]] as const) {
    it(`refuses 4,000 lines of ${name}`, () => {
      const text = line.repeat(4_000);
      const started = performance.now();
      const blocks = blocksOf(text);
      expect(blocks).toHaveLength(1);
      expect(blocks[0].kind).toBe(UNSPLIT);
      expect(performance.now() - started).toBeLessThan(20);
    });
  }

  it("allows one under and refuses one over", () => {
    const allowed = "[a]\n".repeat(MAX_PLAIN_BRACKETS);
    const blocks = blocksOf(allowed);
    expect(blocks.some((b) => b.kind === UNSPLIT)).toBe(false);
    expect(blocks.map((b) => allowed.slice(b.start, b.end)).join("")).toBe(allowed);
    expect(blocksOf("[a]\n".repeat(MAX_PLAIN_BRACKETS + 1))[0].kind).toBe(UNSPLIT);
  });

  it("counts nothing inside a fence, which is one cheap token", () => {
    // A code sample full of links or brackets must not refuse a note that lexes in a fraction of a
    // millisecond: the lines counter already skips fenced lines, and the bracket counters do the same.
    for (const body of ["[a](b)\n".repeat(600), "[".repeat(4_001)]) {
      const text = "```\n" + body + "```";
      const blocks = blocksOf(text);
      expect(blocks.some((b) => b.kind === UNSPLIT), JSON.stringify(body.slice(0, 12))).toBe(false);
      expect(blocks.map((b) => text.slice(b.start, b.end)).join("")).toBe(text);
    }
  });

  it("leaves a wiki-link index note completely alone", () => {
    // A "[[" pair scores zero on this counter, so the note this feature exists for - an index with 2,000 wiki
    // links - keeps its blocks whatever the cap is.
    const index = Array.from({ length: 2_000 }, (_, i) => `[[Note ${i}]]`).join(" ");
    const blocks = blocksOf(index);
    expect(blocks.some((b) => b.kind === UNSPLIT)).toBe(false);
    expect(blocks.map((b) => index.slice(b.start, b.end)).join("")).toBe(index);
  });
});

describe("lexBlocks itself, which until now only this file called", () => {
  it("a table is one token, and its cells are cells rather than a nested header row", () => {
    // This threw "rest.header.map is not a function" for any note with a table: a table cell carries
    // `header: true`, the inline stripper read that as a header row and called .map on a boolean. Nothing
    // called lexBlocks before live preview, so the renderer branch's tests did not catch it.
    const text = "| a | b |\n| - | - |\n| 1 | 2 |\n\nbelow";
    const tokens = lexBlocks(text) as { type?: string; header?: unknown; rows?: unknown[][] }[];
    expect(tokens.map((t) => t.type)).toEqual(["table", "paragraph"]);
    expect(Array.isArray(tokens[0].header)).toBe(true);
    expect(tokens[0].rows).toHaveLength(1);
    expect(blocksOf(text).map((b) => b.kind)).toEqual(["table", "space", "paragraph"]);
  });
});

describe("a raw longer than what is left of the note", () => {
  // marked gives a blockquote or a list at the end of a note a trailing newline the source does not have. The
  // scan used to place the invented character anyway, which made the trailing space block end past the note:
  // `end` came back undefined, and the editor slices with it.
  it("every block still ends at a number inside the note", () => {
    for (const text of ["> quote", "- item", ">-\t*-1#.-----\n=-~~-~~--a-a--", "1. one", "```\nfence"]) {
      const blocks = blocksOf(text);
      expect(blocks.every((b) => Number.isInteger(b.start) && Number.isInteger(b.end)), JSON.stringify(text)).toBe(true);
      expect(blocks[blocks.length - 1].end).toBe(text.length);
      expect(blocks.map((b) => text.slice(b.start, b.end)).join("")).toBe(text);
    }
  });
});
