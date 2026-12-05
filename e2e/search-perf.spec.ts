import { expect, test } from "@playwright/test";
import { openApp, reloadApp } from "./helpers";

/** Search is fast enough to feel live while he types.
 *
 *  The owner named speed as a product requirement in its own right, so the cost of one keystroke over a
 *  large workspace is a behaviour this suite measures on the built app, not a number quoted from a
 *  microbenchmark. The app runs `runSearch` on every keystroke with no debounce (the search input sets
 *  state directly and the results are a memo over it), so one dispatched input event plus the frame that
 *  paints the results is exactly what a person pays for one character.
 *
 *  The ceiling is deliberately loose. The module-level measurement of the same function over the same
 *  2000 notes is about 0.74 ms median; a browser keystroke adds a React commit and up to 50 result rows,
 *  and a CI runner is noisy. 40 ms catches an order-of-magnitude regression (the whole-word head of this
 *  branch measured about 11 ms at module level) without failing on a busy machine.
 */
const NOTES = 2000;
const CEILING_MS = 40;

const PREFIXES = ["w", "wo", "wor", "work", "workf", "meet", "note", "notes", "Homew", "2026-12-05", "follow-up"];

test.describe("search speed", () => {
  test("a keystroke over 2000 notes stays well inside the budget", async ({ page }, testInfo) => {
    await openApp(page);

    // Seed the workspace the way the app stores it, then reload so the app reads it as its own.
    await page.evaluate(
      async ({ dbName, count }) => {
        const para = "the meeting agenda and minutes for the sprint, follow-up on 2026-12-05, tagged v1.2. ";
        const notes = Array.from({ length: count }, (_, i) => ({
          id: `perf${String(i).padStart(5, "0")}`,
          // One note is titled the way a half-typed query in the corpus expects, so the spec can prove a
          // partial word still finds its note over a workspace this size.
          title: i === 1 ? "Homework" : `Note ${i} about workflow`,
          folder: i % 3 ? "Work/Ideas" : "Home",
          content: para.repeat(Math.ceil(1000 / para.length)),
          created: 1,
          updated: 1,
        }));
        const db = await new Promise<IDBDatabase>((resolve, reject) => {
          const request = indexedDB.open(dbName);
          request.onupgradeneeded = () => {
            const opened = request.result;
            if (!opened.objectStoreNames.contains("docs")) opened.createObjectStore("docs", { keyPath: "key" });
          };
          request.onsuccess = () => resolve(request.result);
          request.onerror = () => reject(request.error);
        });
        try {
          await new Promise<void>((resolve, reject) => {
            const tx = db.transaction("docs", "readwrite");
            tx.objectStore("docs").put({ key: "workspace", value: { notes, folders: ["Work", "Home"] } });
            tx.oncomplete = () => resolve();
            tx.onerror = () => reject(tx.error);
          });
        } finally {
          db.close();
        }
      },
      { dbName: "mindcraft", count: NOTES },
    );
    await reloadApp(page);

    const search = page.getByPlaceholder(/^Search notes/);
    await search.fill("");
    // One warm-up pass, so the number reported is the steady-state cost a person typing actually pays.
    await search.fill("w");
    await expect(page.getByText(`Note 0 about workflow`).first()).toBeVisible();

    const samples = await page.evaluate(async (queries: string[]) => {
      const input = document.querySelector('input[placeholder^="Search notes"]') as HTMLInputElement | null;
      if (!input) throw new Error("the search box is not on the page");
      const setValue = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!;
      const times: number[] = [];
      for (let round = 0; round < 3; round++) {
        for (const q of queries) {
          setValue.call(input, q);
          const started = performance.now();
          input.dispatchEvent(new Event("input", { bubbles: true }));
          await new Promise<void>((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve())));
          times.push(performance.now() - started);
        }
      }
      return times;
    }, PREFIXES);

    samples.sort((a, b) => a - b);
    const median = samples[Math.floor(samples.length / 2)];
    const p95 = samples[Math.floor(samples.length * 0.95)];
    const max = samples[samples.length - 1];
    const report = `search keystroke over ${NOTES} notes: median ${median.toFixed(1)} ms, p95 ${p95.toFixed(1)} ms, max ${max.toFixed(1)} ms, ${samples.length} samples, ceiling ${CEILING_MS} ms`;
    console.log(report);
    await testInfo.attach("search-perf.txt", { body: report, contentType: "text/plain" });

    // A query that must match proves the measurement is a real search over the seeded workspace, not an
    // empty list rendering instantly.
    await search.fill("work");
    await expect(page.getByText("Note 0 about workflow").first()).toBeVisible();
    await search.fill("Homew");
    await expect(page.getByText("Homework").first()).toBeVisible();

    expect(median, report).toBeLessThan(CEILING_MS);
  });
});
