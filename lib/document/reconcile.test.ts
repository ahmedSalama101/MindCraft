import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { parseMarkdown } from "./parse";
import { reconcileDocument } from "./reconcile";

type Case = {
  name: string;
  old: string;
  new: string;
  expect: { after: number; sameAsOld: number | null }[];
};

const DIR = join(process.cwd(), "fixtures", "document", "id-continuity");
const cases: Case[] = readdirSync(DIR)
  .filter((f) => f.endsWith(".json"))
  .sort()
  .map((f) => JSON.parse(readFileSync(join(DIR, f), "utf8")) as Case);

describe("block identity across a text edit (ADR-0008 id continuity)", () => {
  it("has every case from the amendment", () => {
    expect(cases).toHaveLength(14);
  });

  for (const c of cases) {
    it(c.name, () => {
      const before = parseMarkdown(c.old);
      const after = reconcileDocument(before, c.new);

      expect(after.blocks, `${c.name}: block count`).toHaveLength(c.expect.length);
      for (const want of c.expect) {
        const block = after.blocks[want.after];
        if (want.sameAsOld === null) {
          expect(
            before.blocks.map((b) => b.id),
            `${c.name}: block ${want.after} should be new, but it took an existing id`,
          ).not.toContain(block.id);
        } else {
          expect(block.id, `${c.name}: block ${want.after} lost the id of block ${want.sameAsOld}`).toBe(before.blocks[want.sameAsOld].id);
        }
      }
      // the reconciled text is still exactly the new text
      expect(after.source).toBe(c.new);
    });
  }

  it("never hands a retired id out again, because the counter only increases", () => {
    const first = parseMarkdown("# أ\n\n- بند\n\nنص\n");
    const retired = first.blocks[1].id;
    const second = reconcileDocument(first, "# أ\n\nنص\n");
    expect(second.blocks.map((b) => b.id)).not.toContain(retired);
    // the same text typed again later is a new block, not the retired one
    const third = reconcileDocument(second, "# أ\n\nنص\n\n- بند\n");
    expect(third.blocks.map((b) => b.id)).not.toContain(retired);
    expect(third.nextId).toBeGreaterThan(second.nextId);
  });

  it("keeps every id when nothing changed", () => {
    const text = "# عنوان\n\nنص\n\n- بند\n";
    const before = parseMarkdown(text);
    const after = reconcileDocument(before, text);
    expect(after.blocks.map((b) => b.id)).toEqual(before.blocks.map((b) => b.id));
    expect(after.nextId).toBe(before.nextId);
  });

  it("gives every block a distinct id after a messy edit", () => {
    const before = parseMarkdown("# أ\n\nنص\n\n- بند\n");
    const after = reconcileDocument(before, "# ب\n\nنص\n\n- بند\n\n```\nكود\n```\n");
    expect(new Set(after.blocks.map((b) => b.id)).size).toBe(after.blocks.length);
  });
});
