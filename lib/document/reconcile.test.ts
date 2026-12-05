import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { parseMarkdown } from "./parse";
import { lcs, reconcileDocument } from "./reconcile";
import { serializeMarkdown } from "./serialize";

type Case = {
  name: string;
  old: string;
  new: string;
  expect: { after: number; sameAsOld: number | null }[];
  /** the exact ids the ADR rule produces, and the counter it leaves behind */
  expectIds: string[];
  nextId: number;
};

const DIR = join(process.cwd(), "fixtures", "document", "id-continuity");
const cases: Case[] = readdirSync(DIR)
  .filter((f) => f.endsWith(".json"))
  .sort()
  .map((f) => JSON.parse(readFileSync(join(DIR, f), "utf8")) as Case);

describe("block identity across a text edit (ADR-0008 id continuity)", () => {
  it("has every required case plus the two worked examples", () => {
    // 14 required by the amendment, plus the ADR's swap example and its identical-block tie example
    expect(cases).toHaveLength(16);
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
      // the reconciled document writes the new text back out: asserted through the serializer, not by
      // copying the input string, which would pass even if a block had been dropped
      expect(after.blocks.map((b) => b.id), `${c.name}: ids`).toEqual(c.expectIds);
      expect(after.nextId, `${c.name}: nextId`).toBe(c.nextId);
      expect(serializeMarkdown(after, { from: "raw" }), `${c.name}: text`).toBe(c.new);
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

/** A reference for the ADR tie-break, written independently of the implementation: enumerate every
 *  maximum matching and take the one earliest in old order, then earliest in new order. */
function oracle(a: string[], b: string[]): [number, number][] {
  const all: [number, number][][] = [];
  const walk = (i: number, j: number, cur: [number, number][]) => {
    if (i >= a.length || j >= b.length) {
      all.push(cur);
      return;
    }
    walk(i + 1, j, cur);
    walk(i, j + 1, cur);
    if (a[i] === b[j]) walk(i + 1, j + 1, [...cur, [i, j]]);
  };
  walk(0, 0, []);
  const best = Math.max(...all.map((m) => m.length));
  const longest = all.filter((m) => m.length === best);
  const key = (m: [number, number][]) => m.flat();
  longest.sort((x, y) => {
    const kx = key(x);
    const ky = key(y);
    for (let i = 0; i < Math.min(kx.length, ky.length); i++) if (kx[i] !== ky[i]) return kx[i] - ky[i];
    return kx.length - ky.length;
  });
  return longest[0] ?? [];
}

describe("the tie-break is the ADR's, checked exhaustively", () => {
  const alphabet = ["x", "y"];
  const sequences = (n: number): string[][] =>
    n === 0 ? [[]] : sequences(n - 1).flatMap((s) => alphabet.map((c) => [...s, c]));

  it("matches the oracle on every sequence pair up to length 4", () => {
    let compared = 0;
    for (let la = 0; la <= 4; la++) {
      for (let lb = 0; lb <= 4; lb++) {
        for (const a of sequences(la)) {
          for (const b of sequences(lb)) {
            const got = lcs(a, b);
            const want = oracle(a, b);
            expect(got, `lcs(${JSON.stringify(a)}, ${JSON.stringify(b)})`).toEqual(want);
            compared++;
          }
        }
      }
    }
    expect(compared).toBe(961);
  });
});
