import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { parseMarkdown } from "./parse";
import { reconcileBlocks } from "./reconcile";

type Case = {
  name: string;
  before: string;
  after: string;
  expect: { after: number; sameAsBefore: number | null }[];
};

const cases: Case[] = JSON.parse(readFileSync(join(process.cwd(), "fixtures", "document", "reconcile.json"), "utf8"));

describe("block identity across a text edit", () => {
  for (const c of cases) {
    it(c.name, () => {
      const before = parseMarkdown(c.before);
      const after = parseMarkdown(c.after);
      const merged = reconcileBlocks(before.blocks, after.blocks);

      expect(merged).toHaveLength(c.expect.length);
      for (const want of c.expect) {
        const block = merged[want.after];
        if (want.sameAsBefore === null) {
          expect(
            before.blocks.map((b) => b.id),
            `${c.name}: block ${want.after} should be new, but it took an existing id`,
          ).not.toContain(block.id);
        } else {
          expect(block.id, `${c.name}: block ${want.after} lost the id of block ${want.sameAsBefore}`).toBe(before.blocks[want.sameAsBefore].id);
        }
      }
    });
  }

  it("never hands a deleted block's id to another block", () => {
    const before = parseMarkdown("# عنوان\n\n- بند\n\nنص\n");
    const deleted = before.blocks[1].id;
    const after = parseMarkdown("# عنوان\n\nنص\n\n```\nكود\n```\n");
    const merged = reconcileBlocks(before.blocks, after.blocks);
    expect(merged.map((b) => b.id)).not.toContain(deleted);
    // and the block that took the deleted block's position is the new one, not the retired id
    expect(merged[2].id).not.toBe(deleted);
  });

  it("holds that invariant on a messy edit", () => {
    const before = parseMarkdown("# أ\n\n- بند\n\n> اقتباس\n\nنص\n");
    const after = parseMarkdown("# أ\n\nنص\n\n| a |\n| --- |\n| 1 |\n");
    const bodies = (b: { raw: string; lead: string }[]) => b.map((x) => x.raw.slice(x.lead.length));
    const keptBodies = bodies(after.blocks);
    const deletedIds = before.blocks.filter((b) => !keptBodies.includes(b.raw.slice(b.lead.length))).map((b) => b.id);
    const merged = reconcileBlocks(before.blocks, after.blocks);
    for (const id of deletedIds) expect(merged.map((b) => b.id)).not.toContain(id);
  });

  it("keeps ids across a reload with no edit at all", () => {
    const text = "# عنوان\n\nنص\n\n- بند\n";
    const merged = reconcileBlocks(parseMarkdown(text).blocks, parseMarkdown(text).blocks);
    expect(merged.map((b) => b.id)).toEqual(parseMarkdown(text).blocks.map((b) => b.id));
  });

  it("gives every block a distinct id after a messy edit", () => {
    const before = parseMarkdown("# أ\n\nنص\n\n- بند\n");
    const after = parseMarkdown("# ب\n\nنص\n\n- بند\n\n```\nكود\n```\n");
    const merged = reconcileBlocks(before.blocks, after.blocks);
    expect(new Set(merged.map((b) => b.id)).size).toBe(merged.length);
  });
});
