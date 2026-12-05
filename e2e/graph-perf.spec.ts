import { expect, test } from "@playwright/test";
import { goToSection, openApp, reloadApp, waitForWorkspace } from "./helpers";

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
// Loose on purpose, like the search budget: a shared runner is noisy, and headless Chrome rasterises
// without a GPU, so most of the frame here is software drawing rather than the simulation. The number is
// therefore a floor, not the phone's number, and the simulation's own bound lives in lib/graph.test.ts.
// The all-pairs version measured 15.3 frames/s on the same machine; this one 24.7.
const MIN_FPS = 20;
const SETTLE_MS = 8000;

test.describe("graph speed", () => {
  test("the graph keeps drawing frames at 2000 notes, then stops when the layout settles", async ({ page }) => {
    await openApp(page);
    // The app seeds its welcome notes on a first run and writes them on a 250ms debounce. Seeding before
    // that write lands lets it overwrite the workspace this test just made, so wait for it first.
    await waitForWorkspace(page, (workspace) => workspace.notes.length > 0, "the app's own first write to commit");

    // Seed the workspace the way the app stores it: a chain of links with a few hubs, which is the shape
    // a real notebook has and the shape that costs the most to lay out.
    await page.evaluate(
      async ({ dbName, count }) => {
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
    expect(fps, `the graph drew ${fps.toFixed(1)} frames/s at ${NOTES} notes`).toBeGreaterThan(MIN_FPS);

    // Now let it settle, then watch a window with nothing happening: the count must not move.
    await page.waitForTimeout(SETTLE_MS);
    const quietStart = await page.evaluate(() => (window as unknown as { __frames?: number }).__frames ?? 0);
    await page.waitForTimeout(1000);
    const quietEnd = await page.evaluate(() => (window as unknown as { __frames?: number }).__frames ?? 0);
    expect(
      quietEnd - quietStart,
      "a settled graph must stop asking for frames instead of animating a still picture",
    ).toBe(0);
  });
});
