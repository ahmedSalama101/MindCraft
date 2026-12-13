import { expect, test } from "@playwright/test";
import { goToSection, openApp, reloadApp, waitForWorkspace, workspaceRecordKey } from "./helpers";
import { IDLE_DRIFT_MS } from "@/lib/graph";

/** The graph has to be usable at the size the notebook is allowed to reach.
 *
 *  `NOTE_LIMIT` is 2000, so 2000 is not a stress test, it is the product's own ceiling. The simulation
 *  used to push every node against every other node every frame: 2000 × 1999 / 2 = 1,999,000 distance
 *  computations before anything was drawn, plus a text label per node. That is not a frame, so the graph
 *  could not honestly claim the workspace size the rest of the app supports.
 *
 *  Two things are measured here, both from outside the app:
 *
 *  1. Frames per second while the layout is settling, counted by wrapping `requestAnimationFrame`. A
 *     frame the app cannot finish is a frame it does not ask for next, so the count is the real frame
 *     rate and not a promise.
 *  2. That it stops. Once the layout has settled the app must stop asking for frames: an animation that
 *     runs forever on a still picture is battery spent on nothing, and on a phone that is the whole
 *     complaint.
 */
const NOTES = Number(process.env.E2E_GRAPH_NOTES ?? 2000);
// No frame-rate floor here on purpose. A frame rate on a shared runner is a machine measurement, not a
// behaviour: it moved between 19 and 39 across two of our own machines on the same commit, so a floor
// either fails honest work or says nothing. What is asserted is what the graph promises: it draws, it
// spends a bounded number of frames, and then it stops. The cost of one simulation frame is bounded in
// lib/graph.test.ts, where the machine noise can be stated and the number is reported.
const MAX_FRAMES = 300; // the app's own cap is 240; the margin covers frames asked for before it opens
const SETTLE_MS = 8000;

test.describe("graph speed", () => {
  test("the graph keeps drawing frames at 2000 notes, then stops when the layout settles", async ({ page }) => {
    await openApp(page);
    // The app's own first write has to land before the seed, or it overwrites it (see search-perf.spec.ts).
    await waitForWorkspace(page, (workspace) => workspace.notes.length > 0, "the app's own first workspace");
    // The app seeds its welcome notes on a first run and writes them on a 250ms debounce. Seeding before
    // that write lands lets it overwrite the workspace this test just made, so wait for it first.
    await waitForWorkspace(page, (workspace) => workspace.notes.length > 0, "the app's own first write to commit");

    // Seed the workspace the way the app stores it: a chain of links with a few hubs, which is the shape
    // a real notebook has and the shape that costs the most to lay out.
    // The record the app opens on: the open space's own key. Writing the legacy `workspace` key seeds a
    // mirror the app does not read, which is a seed that silently does nothing.
    const recordKey = await workspaceRecordKey(page);
    await page.evaluate(
      async ({ dbName, count, recordKey }) => {
        const notes = Array.from({ length: count }, (_, i) => {
          const links = [`[[Note ${(i + 1) % count}]]`];
          if (i % 25 === 0) links.push(`[[Note ${(i + 7) % count}]]`, `[[Note ${(i + 19) % count}]]`);
          return {
            id: `graph${String(i).padStart(5, "0")}`,
            title: `Note ${i}`,
            folder: i % 3 ? "Work" : "Home",
            content: `# Note ${i}\n\n${links.join(" ")}`,
            created: 1,
            updated: 1,
          };
        });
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
            tx.objectStore("docs").put({ key: recordKey, value: { notes, folders: ["Work", "Home"] } });
            tx.oncomplete = () => resolve();
            tx.onerror = () => reject(tx.error);
          });
        } finally {
          db.close();
        }
      },
      { dbName: "mindcraft", count: NOTES, recordKey },
    );
    await reloadApp(page);

    // Count every frame the app asks for, from before the graph is opened.
    await page.evaluate(() => {
      const state = window as unknown as { __frames?: number };
      state.__frames = 0;
      const original = window.requestAnimationFrame.bind(window);
      window.requestAnimationFrame = ((cb: FrameRequestCallback) => {
        state.__frames = (state.__frames ?? 0) + 1;
        return original(cb);
      }) as typeof window.requestAnimationFrame;
    });

    await goToSection(page, "Graph");
    await expect(page.getByText(new RegExp(`^${NOTES} of ${NOTES} notes`))).toBeVisible();
    await expect(page.locator("canvas")).toBeVisible();

    // The first 1.5s after the graph opens: this is the settling work, and the number that was single
    // digits per second before the simulation was made near-linear.
    const start = await page.evaluate(() => (window as unknown as { __frames?: number }).__frames ?? 0);
    await page.waitForTimeout(1500);
    const end = await page.evaluate(() => (window as unknown as { __frames?: number }).__frames ?? 0);
    const fps = (end - start) / 1.5;
    test.info().annotations.push({ type: "graph-fps", description: `${fps.toFixed(1)} frames/s at ${NOTES} notes` });
    console.log(`graph: ${fps.toFixed(1)} frames/s at ${NOTES} notes while settling`);
    // It has to have drawn, and it has to have stopped by itself: a loop that died on the first frame and
    // a loop that never stops both look like "no frames" from here without both halves of this.
    expect(end - start, "the graph has to draw at 2000 notes").toBeGreaterThan(20);
    expect(end - start, "and it must stop inside its own frame budget, not run on").toBeLessThanOrEqual(MAX_FRAMES);

    // Now let it settle, then watch a window with nothing happening: the count must not move.
    await page.waitForTimeout(SETTLE_MS);
    // And let the idle drift run out first. The app keeps the picture breathing for IDLE_DRIFT_MS after it
    // settles, so a quiet window measured inside that is measuring the drift, not a graph that never stops -
    // which is what this assertion used to do.
    await page.waitForTimeout(IDLE_DRIFT_MS);
    const quietStart = await page.evaluate(() => (window as unknown as { __frames?: number }).__frames ?? 0);
    await page.waitForTimeout(1000);
    const quietEnd = await page.evaluate(() => (window as unknown as { __frames?: number }).__frames ?? 0);
    expect(
      quietEnd - quietStart,
      "a settled graph must stop asking for frames instead of animating a still picture",
    ).toBe(0);

    // Leaving the tab unmounts the graph. Coming back must show the picture that was there, not the
    // starting ring settled all over again: that is a second full settle every time he looks at his
    // notes, and the layout he left is the layout he expects to find.
    //
    // The picture is compared, not the frame count. A frame count cannot answer this question any more:
    // the idle drift asks for a frame on every vsync while it breathes, so a returned graph drawing its
    // drift and a returned graph settling a fresh layout both look like "frames are moving". What the
    // person sees is the arrangement, so that is what is measured - where the ink sits, in a 4x4 grid of
    // the canvas, before leaving and after coming back.
    const grid = () => page.evaluate((): number[] | null => {
      const canvas = document.querySelector("canvas") as HTMLCanvasElement | null;
      if (!canvas) return null;
      const ctx = canvas.getContext("2d");
      if (!ctx) return null;
      const { width, height } = canvas;
      const data = ctx.getImageData(0, 0, width, height).data;
      const bg = [data[0], data[1], data[2], data[3]];
      const cells = Array.from({ length: 16 }, () => 0);
      for (let x = 0; x < width; x++) {
        for (let y = 0; y < height; y++) {
          const i = (y * width + x) * 4;
          if (Math.abs(data[i] - bg[0]) + Math.abs(data[i + 1] - bg[1]) + Math.abs(data[i + 2] - bg[2]) <= 24) continue;
          cells[Math.min(3, Math.floor((y / height) * 4)) * 4 + Math.min(3, Math.floor((x / width) * 4))] += 1;
        }
      }
      return cells;
    });

    const left = await grid();
    expect(left, "the graph drew something to compare").not.toBeNull();
    await goToSection(page, "Notes");
    const away = await page.evaluate(() => (window as unknown as { __frames?: number }).__frames ?? 0);
    await goToSection(page, "Graph");
    await expect(page.locator("canvas")).toBeVisible();
    await page.waitForTimeout(1000);
    const back = await page.evaluate(() => (window as unknown as { __frames?: number }).__frames ?? 0);
    const returned = await grid();
    expect(returned, "the graph drew again after coming back").not.toBeNull();
    const total = (cells: number[]) => cells.reduce((a, b) => a + b, 0);
    const shared = left && returned
      ? left.reduce((sum, n, i) => sum + Math.min(n, returned[i]), 0) / Math.max(1, total(left))
      : 0;
    console.log(`graph: ${(back - away)} frames after returning; ${(shared * 100).toFixed(1)}% of the ink in the same cells`);
    // A layout that settled again restarts from the starting ring and redistributes the picture, which shows
    // up as ink moving between cells. The drift moves nodes by about three pixels, so the bar is generous
    // but it is nowhere near a fresh layout.
    expect(shared, "the picture he left is the picture he comes back to").toBeGreaterThan(0.9);
  });
});
