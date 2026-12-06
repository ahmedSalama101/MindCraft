import { describe, expect, it } from "vitest";
import { blocksOf, UNSPLIT } from "./blocks";
import { blockAt, editableAt, restep, splice, SPACE, type Split } from "./block-edit";

/** The invariant every result has to keep: the blocks tile the note, in order, with no gap and no overlap,
 *  and joining them gives the note back. A boundary off by one duplicates or drops a character at the seam. */
function tiles(text: string, blocks: { start: number; end: number }[]) {
  let at = 0;
  for (const b of blocks) {
    expect(b.start).toBe(at);
    expect(b.end).toBeGreaterThan(b.start);
    at = b.end;
  }
  expect(at).toBe(text.length);
  expect(blocks.map((b) => text.slice(b.start, b.end)).join("")).toBe(text);
}

function split(text: string): Split {
  return { text, blocks: blocksOf(text) };
}

/** A note of `n` paragraphs, each a couple of lines, which is what a long note looks like. */
function note(n: number): string {
  return Array.from({ length: n }, (_, i) => `Paragraph ${i}\nsecond line of ${i}`).join("\n\n");
}

describe("restep: ordinary typing inside one block", () => {
  it("parses nothing, and only the edited block's length changes", () => {
    const text = note(200);
    const before = split(text);
    // One character typed inside the last paragraph, in the middle of its first line.
    const at = text.length - 20;
    const next = text.slice(0, at) + "x" + text.slice(at);
    const { blocks, lexed } = restep(before, next);
    expect(lexed).toBe(0);
    tiles(next, blocks);
    expect(blocks.length).toBe(before.blocks.length);
    // Every block before the edited one is byte-identical, and every block after it has the same text.
    const edited = blockAt(before.blocks, at);
    for (let i = 0; i < edited; i++) {
      expect(next.slice(blocks[i].start, blocks[i].end)).toBe(text.slice(before.blocks[i].start, before.blocks[i].end));
      expect(blocks[i].kind).toBe(before.blocks[i].kind);
    }
    for (let i = edited + 1; i < blocks.length; i++) {
      expect(next.slice(blocks[i].start, blocks[i].end)).toBe(text.slice(before.blocks[i].start, before.blocks[i].end));
      expect(blocks[i].kind).toBe(before.blocks[i].kind);
    }
  });

  it("does not grow with the note: 2,000 paragraphs cost the same zero as 2", () => {
    const small = split(note(2));
    const large = split(note(2_000));
    const type = (s: Split) => restep(s, s.text.slice(0, s.text.length - 5) + "x" + s.text.slice(s.text.length - 5));
    expect(type(small).lexed).toBe(0);
    expect(type(large).lexed).toBe(0);
  });

  it("a replacement of the same length keeps every offset where it was", () => {
    const text = "alpha\n\nbeta\n\ngamma";
    const before = split(text);
    const at = text.indexOf("beta");
    const next = text.slice(0, at) + "BETA" + text.slice(at + 4);
    const { blocks, lexed } = restep(before, next);
    expect(lexed).toBe(0);
    expect(blocks).toEqual(before.blocks);
    tiles(next, blocks);
  });

  it("deleting a character inside a block moves the boundary back by one", () => {
    const text = note(50);
    const before = split(text);
    const at = text.indexOf("second line of 10") + 3;
    const next = text.slice(0, at) + text.slice(at + 1);
    const { blocks, lexed } = restep(before, next);
    expect(lexed).toBe(0);
    tiles(next, blocks);
    expect(blocks[blocks.length - 1].end).toBe(next.length);
  });
});

describe("restep: an edit that can move a boundary", () => {
  it("Enter at the end of a paragraph lexes one window, not the note", () => {
    const text = note(200);
    const before = split(text);
    const next = text + "\n";
    const { blocks, lexed } = restep(before, next);
    expect(lexed).toBeGreaterThan(0);
    expect(lexed).toBeLessThan(text.length / 10);
    tiles(next, blocks);
    expect(blocks.length).toBe(before.blocks.length + 1);
    expect(blocks[blocks.length - 1].kind).toBe(SPACE);
  });

  it("backspacing the blank line between two paragraphs merges them into one", () => {
    const text = "alpha\n\nbeta";
    const before = split(text);
    expect(before.blocks.length).toBe(3);
    // The blank line is its own block; deleting it is an edit inside that block.
    const next = "alpha\nbeta";
    const { blocks } = restep(before, next);
    tiles(next, blocks);
    expect(blocks.length).toBe(1);
    expect(blocks[0].kind).toBe("paragraph");
  });

  it("a second blank line splits one block into two, and the split survives the next keystroke", () => {
    const text = "alpha\nbeta";
    const before = split(text);
    expect(before.blocks.length).toBe(1);
    const one = "alpha\n\nbeta";
    const first = restep(before, one);
    tiles(one, first.blocks);
    expect(first.blocks.length).toBe(3);
    const two = "alpha\n\nbetax";
    const second = restep({ text: one, blocks: first.blocks }, two);
    expect(second.lexed).toBe(0);
    tiles(two, second.blocks);
    expect(second.blocks.length).toBe(3);
  });

  it("typing a closing fence inside a code block ends it, and the text after it becomes its own block", () => {
    const text = "```\nconst a = 1;\nconst b = 2;\n```\n\nafter";
    const before = split(text);
    expect(before.blocks[0].kind).toBe("code");
    // Replace the second line of the fence with a closing fence, with no line ending added or removed.
    const at = text.indexOf("const b = 2;");
    const next = text.slice(0, at) + "```" + text.slice(at + "const b = 2;".length);
    const { blocks } = restep(before, next);
    tiles(next, blocks);
    expect(blocks[0].kind).toBe("code");
    expect(next.slice(blocks[0].start, blocks[0].end)).toBe("```\nconst a = 1;\n```");
    expect(blocks.length).toBeGreaterThan(before.blocks.length);
  });

  it("typing inside a fence is a window, not a shift, because the next line could close it", () => {
    const text = "```\n" + "line\n".repeat(50) + "```\n\nafter";
    const before = split(text);
    const at = text.indexOf("line\nline") + 2;
    const next = text.slice(0, at) + "x" + text.slice(at);
    const { blocks, lexed } = restep(before, next);
    expect(lexed).toBeGreaterThan(0);
    tiles(next, blocks);
    expect(blocks.length).toBe(before.blocks.length);
  });

  it("pasting a paragraph with blank lines splits the block it landed in", () => {
    const text = note(20);
    const before = split(text);
    const at = text.indexOf("Paragraph 10");
    const next = text.slice(0, at) + "one\n\ntwo\n\nthree" + text.slice(at);
    const { blocks } = restep(before, next);
    tiles(next, blocks);
    expect(blocks.length).toBeGreaterThan(before.blocks.length + 2);
  });
});

describe("restep: the cases that must not parse at all", () => {
  it("an unchanged note is returned as it was", () => {
    const before = split(note(30));
    const { blocks, lexed } = restep(before, before.text);
    expect(lexed).toBe(0);
    expect(blocks).toBe(before.blocks);
  });

  it("a note that was refused stays refused without a parse", () => {
    const huge = "[a]\n".repeat(4_000);
    const before = split(huge);
    expect(before.blocks).toHaveLength(1);
    expect(before.blocks[0].kind).toBe(UNSPLIT);
    const next = huge + "x";
    const { blocks, lexed } = restep(before, next);
    expect(lexed).toBe(0);
    expect(blocks).toHaveLength(1);
    expect(blocks[0]).toEqual({ start: 0, end: next.length, kind: UNSPLIT });
  });

  it("the first character of an empty note is one parse of one character", () => {
    const before = split("");
    const { blocks, lexed } = restep(before, "a");
    expect(lexed).toBe(1);
    expect(blocks).toEqual([{ start: 0, end: 1, kind: "paragraph" }]);
  });
});

describe("restep keeps the tiling over a run of edits", () => {
  it("a typing session across blocks, new lines and a fence", () => {
    let text = "Title\n\nFirst paragraph.\n\n```\ncode\n```\n\nLast paragraph.";
    let splitNow = split(text);
    const steps = [
      () => text.replace("First paragraph.", "First paragraph, edited."),
      () => text + "\nmore",
      () => text.replace("more", "more\n\nnew paragraph"),
      () => text.replace("Last paragraph.", "Last paragraph.\n\n- item one\n- item two"),
      () => text.replace("- item one", "- item 1"),
      () => text.replace("code", "code\nmore code"),
      () => text.replace("\n\nnew paragraph", ""),
    ];
    for (const step of steps) {
      const next = step();
      const result = restep({ text, blocks: splitNow.blocks }, next);
      tiles(next, result.blocks);
      text = next;
      splitNow = { text: next, blocks: result.blocks };
    }
  });
});

describe("the caret's block", () => {
  it("a blank line is not a place to type: the caret lands on the next block with text", () => {
    const text = "alpha\n\nbeta";
    const blocks = blocksOf(text);
    const gap = text.indexOf("\n\n");
    expect(blocks[blockAt(blocks, gap)].kind).toBe(SPACE);
    const target = editableAt(blocks, gap);
    expect(text.slice(blocks[target].start, blocks[target].end)).toBe("beta");
  });

  it("a caret at the very end of the note belongs to the last block", () => {
    const text = "alpha\n\nbeta";
    const blocks = blocksOf(text);
    const i = editableAt(blocks, text.length);
    expect(text.slice(blocks[i].start, blocks[i].end)).toBe("beta");
  });

  it("a note of only blank lines still has an editable block to fall back to", () => {
    const blocks = blocksOf("\n\n\n");
    expect(editableAt(blocks, 1)).toBe(0);
  });
});

describe("splice", () => {
  it("replaces exactly one block and leaves the rest of the note byte-identical", () => {
    const text = "alpha\n\nbeta\n\ngamma";
    const blocks = blocksOf(text);
    const b = blocks[2];
    expect(text.slice(b.start, b.end)).toBe("beta");
    expect(splice(text, b, "BETA!")).toBe("alpha\n\nBETA!\n\ngamma");
  });
});
