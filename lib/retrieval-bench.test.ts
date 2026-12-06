import { describe, expect, it } from "vitest";
import { addToIndex, buildIndex, rankWith } from "./retrieval";
import { planAnswer } from "./answer";
import type { Note } from "./notes";

/** The measurements the retrieval design promised, run only when asked:
 *
 *    BENCH=1 npx vitest run lib/retrieval-bench.test.ts
 *
 *  It is a `.test.ts` file so it uses the same module loader and the same machine class as the suite, and it
 *  is skipped by default so CI never turns a machine's speed into a failing test. The numbers it prints are
 *  what the design's "build p95 at 2,000 notes" and "retrieval p95" mean; the thresholds are asserted, so a
 *  regression is a failure rather than a paragraph nobody rereads.
 *
 *  This is not a phone. It is the machine that runs the suite; a phone is slower, and the design says so.
 */

const WORDS = "budget project meeting notes idea plan review deadline client invoice design sprint roadmap".split(" ");
const ARABIC = "مشروع اجتماع ملاحظات فكرة خطة مراجعة عميل فاتورة تصميم طريق".split(" ");

/** A deterministic 2 KB note, the shape the design's numbers were quoted for. */
function noteAt(i: number): Note {
  let seed = i * 2654435761;
  const pick = (list: string[]) => {
    seed = (seed * 1103515245 + 12345) & 0x7fffffff;
    return list[seed % list.length];
  };
  const lines: string[] = [`# Note ${i}`, ""];
  for (let p = 0; p < 12; p++) {
    const sentence = Array.from({ length: 14 }, () => (i % 3 === 0 ? pick(ARABIC) : pick(WORDS))).join(" ");
    lines.push(`${sentence}.`, "");
  }
  return { id: `n${String(i).padStart(5, "0")}`, title: `Note ${i}`, folder: "", content: lines.join("\n"), created: i, updated: i };
}

const ms = (v: number) => Math.round(v * 100) / 100;
const pct = (values: number[], p: number) => {
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.min(sorted.length - 1, Math.floor((p / 100) * sorted.length))];
};

function time<T>(fn: () => T): [T, number] {
  const t0 = performance.now();
  const out = fn();
  return [out, performance.now() - t0];
}

describe.skipIf(!process.env.BENCH)("retrieval measurements", () => {
  const QUERIES = ["budget review", "client invoice deadline", "مشروع اجتماع", "roadmap sprint", "design notes", "plan meeting idea", "فاتورة عميل", "notes"];

  for (const size of [500, 2000, 5000]) {
    it(`builds and searches ${size} notes of 2 KB`, () => {
      const notes = Array.from({ length: size }, (_, i) => noteAt(i));
      const bytes = notes.reduce((n, x) => n + x.content.length, 0);
      const builds: number[] = [];
      for (let run = 0; run < (size > 2000 ? 5 : 12); run++) {
        const [, took] = time(() => buildIndex(notes));
        builds.push(took);
      }
      const index = buildIndex(notes);
      const searches: number[] = [];
      const plans: number[] = [];
      for (let run = 0; run < 60; run++) {
        const q = QUERIES[run % QUERIES.length];
        const [, search] = time(() => rankWith(index, q, { limit: 6 }));
        searches.push(search);
        const [, plan] = time(() => planAnswer(notes, q, { index }));
        plans.push(plan);
      }
      // One note saved, the update the panel does on every edit.
      const updates: number[] = [];
      for (let run = 0; run < 200; run++) {
        const changed = { ...notes[run % notes.length], updated: 1_000_000 + run };
        const [, took] = time(() => addToIndex(index, changed));
        updates.push(took);
      }
      console.log(
        `\n${size} notes, ${(bytes / 1_000_000).toFixed(1)} MB of text\n` +
          `  build      p50 ${ms(pct(builds, 50))} ms   p95 ${ms(pct(builds, 95))} ms\n` +
          `  search     p50 ${ms(pct(searches, 50))} ms   p95 ${ms(pct(searches, 95))} ms\n` +
          `  plan       p50 ${ms(pct(plans, 50))} ms   p95 ${ms(pct(plans, 95))} ms\n` +
          `  one save   p50 ${ms(pct(updates, 50))} ms   p95 ${ms(pct(updates, 95))} ms`,
      );
      expect(index.entries.size).toBe(size);
      if (size === 2000) {
        // The design's numbers: a build under 400 ms and a search under 100 ms on a phone-class machine.
        // This machine is faster than a phone, so the assertion is a floor against regressions, not proof of
        // the phone figure.
        expect(pct(builds, 95)).toBeLessThan(400);
        expect(pct(searches, 95)).toBeLessThan(100);
        expect(pct(plans, 95)).toBeLessThan(150);
        expect(pct(updates, 95)).toBeLessThan(5);
      }
    });
  }
});
