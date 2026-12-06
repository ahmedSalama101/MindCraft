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
    // One character in, not at the line's first character: an edit that starts on the first character of a
    // line is the case the next test covers, and it is a window on purpose.
    const at = text.indexOf("beta") + 1;
    const next = text.slice(0, at) + "ETA" + text.slice(at + 3);
    const { blocks, lexed } = restep(before, next);
    expect(lexed).toBe(0);
    expect(blocks).toEqual(before.blocks);
    tiles(next, blocks);
  });

  it("a character typed at a line's first character is a window, because that is what the line now starts with", () => {
    const text = "alpha\n\nbeta\n\ngamma";
    const at = text.indexOf("beta");
    const next = text.slice(0, at) + "#" + text.slice(at);
    const { blocks, lexed } = restep(split(text), next);
    expect(lexed).toBeGreaterThan(0);
    tiles(next, blocks);
    agreesWithFullSplit(next, blocks);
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
    // The text that was the closing fence is now an opening one, so "after" is inside a code block rather
    // than a paragraph of its own.
    const last = blocks[blocks.length - 1];
    expect(next.slice(last.start, last.end)).toBe("```\n\nafter");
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

/** restep has to agree with a full split on the block structure, because the editor keys on it: a stale kind
 *  or a boundary left where the parser no longer draws one is a block that renders as the wrong thing. The
 *  only thing restep is allowed to save is the parse. */
function agreesWithFullSplit(text: string, blocks: { start: number; end: number; kind: string }[]) {
  const full = blocksOf(text);
  if (full.some((b) => b.kind === UNSPLIT)) return;
  expect(blocks.map((b) => ({ start: b.start, end: b.end, kind: b.kind }))).toEqual(full.map((b) => ({ start: b.start, end: b.end, kind: b.kind })));
  expect(blocks.every((b) => b.end > b.start), "a block with no text in it").toBe(true);
}

describe("restep: a single character can change what a line is", () => {
  it("deleting the space in a list marker splits one list into list, paragraph, list", () => {
    const text = "a\n\n- one\n\n- two\n\n- three\n\n- four\n\nb";
    const before = split(text);
    const at = text.indexOf("- three") + 1;
    const next = text.slice(0, at) + text.slice(at + 1);
    const { blocks } = restep(before, next);
    tiles(next, blocks);
    agreesWithFullSplit(next, blocks);
  });

  it("deleting the space in the only list item makes it a paragraph", () => {
    const text = "one\n\n- x\n";
    const before = split(text);
    const at = text.indexOf("- x") + 1;
    const next = text.slice(0, at) + text.slice(at + 1);
    const { blocks } = restep(before, next);
    tiles(next, blocks);
    agreesWithFullSplit(next, blocks);
    expect(blocks.some((b) => b.kind === "list")).toBe(false);
  });

  it("deleting the first character of the note leaves no empty block behind", () => {
    const text = "a\n\nb\n";
    const before = split(text);
    const next = text.slice(1);
    const { blocks } = restep(before, next);
    tiles(next, blocks);
    agreesWithFullSplit(next, blocks);
    expect(blocks.every((b) => b.end > b.start)).toBe(true);
  });

  for (const marker of ["#", "-", ">", "`", "|", "*", "1."]) {
    it(`typing ${JSON.stringify(marker)} at the start of a line inside a paragraph changes the block`, () => {
      const text = "alpha\nbeta\n\ngamma";
      const before = split(text);
      const at = text.indexOf("beta");
      const next = text.slice(0, at) + marker + text.slice(at);
      const { blocks } = restep(before, next);
      tiles(next, blocks);
      agreesWithFullSplit(next, blocks);
    });
  }

  it("typing inside a list item keeps the fast path, because the marker's whitespace is the prefix", () => {
    const text = "alpha\n\n- one\n- two";
    const before = split(text);
    // After "- o", so the line's opening bytes are untouched: the item's content indent, which is what decides
    // where the list ends, is set by the whitespace after the marker and cannot have moved.
    const at = text.indexOf("- one") + 4;
    const next = text.slice(0, at) + "x" + text.slice(at);
    const { blocks, lexed } = restep(before, next);
    expect(lexed).toBe(0);
    tiles(next, blocks);
    agreesWithFullSplit(next, blocks);
  });
});

describe("restep against a full split, over many single edits", () => {
  it("11,575 edits from correct states, across seven seeds and twenty-four notes", () => {
    const corpus = [
      "a\n\n- one\n\n- two\n\n- three\n\nb",
      "one\n\n- x\n",
      "a\n\nb\n",
      "alpha\nbeta\n\ngamma",
      "# Title\n\nprose here\n\n- item one\n- item two\n\n> quoted\n\n```\ncode\n```\n\nafter",
      "| a | b |\n| - | - |\n| 1 | 2 |\n\nbelow",
      "intro\n\n1. first\n2. second\n\n- [ ] open\n- [x] done",
      "line one\nline two\n\n### heading\n\ntext with [[a wiki link]] in it",
      "> quoted\n> more\n\nplain\n\n---\n\nend",
      "```js\nconst a = 1;\n```\n\n- item\n\n# head",
      "مرحبا بالعالم\n\n- بند أول\n- بند ثاني\n\nEnglish here",
      "",
      "    indented code\n    more\n\nafter",
      "text\n===\n\nparagraph",
      "- a\n  - b\n    - c\n\n1) one\n2) two",
      "para\n\n---\n\n```\nfence\n```\n\n| x | y |\n| - | - |\n| 1 | 2 |\n\nend",
      "> quote",
      "- item",
      "1. one",
      "-  wide\n\n  cont\n",
      "- a\n\n- b\n\n  cont\n",
      "- a\n\n  cont\n\n- b\n",
      "- one\n  - two\n\n    deep\n\n  back\n\n- three\n",
      "1. first\n\n   indented under the item\n\n2. second\n",
      Array.from({ length: 30 }, (_, i) => `Paragraph ${i}\nsecond ${i}`).join("\n\n"),
    ];
    const inserts = ["#", "-", ">", "`", "|", "*", " ", "a", "\n", "1.", "=", "~", "\t"];
    let edits = 0;
    for (const seed0 of [1, 42, 7, 99, 12345, 555, 31337]) {
      let seed = seed0;
      const rand = () => ((seed = (seed * 1_103_515_245 + 12_345) & 0x7fffffff) / 0x7fffffff);
      for (const text of corpus) {
        let current = text;
        for (let step = 0; step < 80; step++) {
          if (!current.length) break;
          const at = Math.floor(rand() * current.length);
          const kind = rand();
          let next: string;
          if (kind < 0.34) next = current.slice(0, at) + current.slice(at + 1);
          else if (kind < 0.67) next = current.slice(0, at) + inserts[Math.floor(rand() * inserts.length)] + current.slice(at);
          else next = current.slice(0, at) + "-" + current.slice(at + 1);
          if (next === current) continue;
          // Each edit is applied from a correct state, so one divergence cannot mask the next one.
          const result = restep(split(current), next);
          tiles(next, result.blocks);
          agreesWithFullSplit(next, result.blocks);
          current = next;
          edits++;
        }
      }
    }
    expect(edits).toBeGreaterThan(11_000);
  });
});

describe("a refusal is sticky only while the note is still past a cap", () => {
  it("a note over the bracket cap keeps its refusal without a parse", () => {
    const huge = "[a]\n".repeat(4_000);
    const before = split(huge);
    expect(before.blocks[0].kind).toBe(UNSPLIT);
    const { blocks, lexed } = restep(before, huge + "x");
    expect(lexed).toBe(0);
    expect(blocks[0].kind).toBe(UNSPLIT);
  });

  it("a note that was refused and is now small splits again", () => {
    // The other refusal: a raw the source does not contain. It is not about size, so it must not stick.
    const before = { text: ">-\t*-1#.-----\n=-~~-~~--a-a--", blocks: [{ start: 0, end: 29, kind: UNSPLIT }] };
    const next = before.text + "\n\nplain";
    const { blocks, lexed } = restep(before, next);
    expect(lexed).toBe(next.length);
    expect(blocks.some((b) => b.kind === UNSPLIT)).toBe(false);
    tiles(next, blocks);
  });
});

describe("the end of a list block is the mirror of the start of a line", () => {
  it("a space typed after the last character of a list is a space block, not part of the list", () => {
    const text = "- one\n- two\n- three\n";
    const next = text.slice(0, 19) + " " + text.slice(19);
    const { blocks, lexed } = restep(split(text), next);
    expect(lexed).toBeGreaterThan(0);
    tiles(next, blocks);
    agreesWithFullSplit(next, blocks);
  });

  it("a character typed at the end of the last item is still the fast path", () => {
    const text = "- one\n- two\n- three\n";
    const next = text.slice(0, 19) + "x" + text.slice(19);
    expect(restep(split(text), next).lexed).toBe(0);
  });
});

describe("a list takes the fast path, because its boundary lives in the line prefix", () => {
  // The over-correction this replaces made a long list the slow case: with every list edit on the window
  // path, one keystroke in a 4,000-item list re-lexed the whole list three times over, 100 ms against 7.6 ms
  // before the marker fix. The marker's whitespace is part of the line's prefix, so an edit after the prefix
  // cannot move the list's boundary, and the prefix rule is the whole guard.
  it("typing inside an item of a four-thousand-item list parses nothing", () => {
    const text = Array.from({ length: 4_000 }, (_, i) => `- item ${i}`).join("\n") + "\n";
    const before = split(text);
    const at = text.indexOf("- item 2,000") + "- item 2".length;
    const next = text.slice(0, at) + "x" + text.slice(at);
    const { blocks, lexed } = restep(before, next);
    expect(lexed).toBe(0);
    tiles(next, blocks);
    agreesWithFullSplit(next, blocks);
  });

  it("a space typed straight after the marker is not the fast path", () => {
    const text = "- one\n- two\n";
    const next = "-  one\n- two\n";
    expect(restep(split(text), next).lexed).toBeGreaterThan(0);
  });
});

describe("a space inside a list marker moves a boundary two blocks away", () => {
  // The review's three cases. A list item's content indent is set by the whitespace after its marker, and that
  // indent decides whether an indented block after a blank line belongs to the item, so the boundary that moves
  // is not the one the edit landed in.
  it("A: deleting a space from the marker pulls the indented block out of the list", () => {
    const text = "-  wide\n\n  cont\n";
    const next = "- wide\n\n  cont\n";
    const { blocks } = restep(split(text), next);
    tiles(next, blocks);
    agreesWithFullSplit(next, blocks);
  });

  it("B: adding a space to the marker pushes the indented block out of the list", () => {
    const text = "- a\n\n- b\n\n  cont\n";
    const next = "- a\n\n-  b\n\n  cont\n";
    const { blocks } = restep(split(text), next);
    tiles(next, blocks);
    agreesWithFullSplit(next, blocks);
  });

  it("C: adding a space to the first marker splits the list around the indented block", () => {
    const text = "- a\n\n  cont\n\n- b\n";
    const next = "-  a\n\n  cont\n\n- b\n";
    const { blocks } = restep(split(text), next);
    tiles(next, blocks);
    agreesWithFullSplit(next, blocks);
  });
});
