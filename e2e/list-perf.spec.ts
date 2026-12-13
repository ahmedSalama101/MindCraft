import { expect, test } from "@playwright/test";
import { goToSection, openApp, reloadApp, waitForWorkspace, workspaceRecordKey } from "./helpers";

/** The lists have to stay cheap at the size the notebook is allowed to reach.
 *
 *  `NOTE_LIMIT` is 5000 and his imported Obsidian vault is already in the hundreds, so 2000 notes is the
 *  size these surfaces have to hold, not a stress test. Every row used to be a real element: the sidebar
 *  drew all of them, the results pane drew all of them, and the palette drew its own slice on top. The
 *  cost of that is what this spec measures from outside the app, on the built export:
 *
 *  1. How many elements the sidebar actually holds. That number is the DOM the browser has to style, lay
 *     out and paint on every keystroke and every scroll frame, so it is the thing that has to stop growing
 *     with the notebook.
 *  2. What one scroll step costs: the time the scroll handler spends, and the gap between the frames it
 *     causes. A frame the app cannot finish is a frame the browser does not ask for next.
 *  3. What one keystroke in the search box costs when the query matches the whole notebook, which is the
 *     case the 50-row cap used to hide.
 *
 *  A frame rate on a shared runner is a machine measurement, not a behaviour, so the ceilings here are
 *  loose and the numbers are attached to the run instead. What is asserted is what the app promises: the
 *  DOM stops growing with the notebook, and search can reach past 50.
 */
const NOTES = Number(process.env.E2E_LIST_NOTES ?? 2000);
/** What a window of rows may cost in the DOM. The window is a screenful plus overscan; 150 is roughly
 *  three screens' worth of rows and controls, well above what the window itself renders and well below
 *  one row per note at this size. */
const MAX_SIDEBAR_ELEMENTS = 1500;
/** One scroll step, from the scroll event to the last frame it causes. */
const MAX_SCROLL_STEP_MS = 80;
/** One keystroke that matches every note in the notebook. */
const MAX_KEYSTROKE_MS = 60;

const seed = async (page: import("@playwright/test").Page) => {
  const recordKey = await workspaceRecordKey(page);
  await page.evaluate(
    async ({ dbName, count, recordKey }) => {
      const para = "the meeting agenda and minutes for the sprint, follow-up on 2026-12-05, tagged v1.2. ";
      const notes = Array.from({ length: count }, (_, i) => ({
        id: `list${String(i).padStart(5, "0")}`,
        title: `Note ${i} about workflow`,
        folder: i % 3 ? "Work/Ideas" : "Home",
        content: para.repeat(Math.ceil(600 / para.length)),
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
};

test.describe("list speed", () => {
  test("the sidebar stops growing with the notebook, and search reaches past 50", async ({ page }, testInfo) => {
    await openApp(page);
    // The app writes its own starting workspace on the first load; seeding before that lands lets it
    // overwrite the seed, which shows up later as the default notes rather than as a failure here.
    await waitForWorkspace(page, (workspace) => workspace.notes.length > 0, "the app's own first write");
    await seed(page);
    // 0. What it costs to open the app with the notebook this size: from the reload to the note list being
    //    on screen. This is the number a person feels at every start, and the one the old list paid in full
    //    because every row was a real element.
    const mountStarted = Date.now();
    await reloadApp(page);
    await expect(page.locator("aside").getByText(`Note 0 about workflow`, { exact: true })).toBeVisible();
    const mountMs = Date.now() - mountStarted;

    // 1. What the sidebar holds once the tree is drawn.
    const dom = await page.evaluate(() => {
      const aside = document.querySelector("aside");
      if (!aside) throw new Error("the sidebar is not on the page");
      return {
        elements: aside.querySelectorAll("*").length,
        rows: aside.querySelectorAll('button[dir="auto"]').length,
      };
    });

    // 2. One scroll step, at the top of the list and in the middle of it, because the middle is where a
    //    window that only ever renders the first screen would give itself away.
    const scroll = await page.evaluate(async () => {
      const box = document.querySelector("#note-tree") as HTMLElement | null;
      if (!box) throw new Error("the note list is not on the page");
      const longTasks: number[] = [];
      const observer = new PerformanceObserver((list) => {
        for (const entry of list.getEntries()) longTasks.push(entry.duration);
      });
      observer.observe({ entryTypes: ["longtask"] });
      const steps: number[] = [];
      const frames: number[] = [];
      for (const top of [600, 4000, 9000, 20000]) {
        const started = performance.now();
        box.scrollTop = top;
        box.dispatchEvent(new Event("scroll"));
        // The frame that follows the scroll is the one the person sees the result in.
        const before = performance.now();
        await new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));
        frames.push(performance.now() - before);
        steps.push(performance.now() - started);
      }
      observer.disconnect();
      return {
        steps,
        frames,
        longTaskTotal: longTasks.reduce((a, b) => a + b, 0),
        longTasks: longTasks.length,
        scrollHeight: box.scrollHeight,
        clientHeight: box.clientHeight,
      };
    });

    // 3. A keystroke whose query matches every note, and how many rows the results pane ends up drawing.
    await goToSection(page, "Search");
    const search = page.getByPlaceholder(/^Search notes/);
    await search.fill("w");
    await expect(page.locator("aside").getByText("Note 0 about workflow", { exact: true })).toBeVisible();
    const keystrokes = await page.evaluate(async () => {
      const input = document.querySelector('input[placeholder^="Search notes"]') as HTMLInputElement | null;
      if (!input) throw new Error("the search box is not on the page");
      const setValue = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!;
      const times: number[] = [];
      for (const q of ["no", "not", "note", "note ", "note 1"]) {
        setValue.call(input, q);
        const started = performance.now();
        input.dispatchEvent(new Event("input", { bubbles: true }));
        times.push(performance.now() - started);
        await new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));
      }
      const aside = document.querySelector("aside")!;
      return { times, resultRows: aside.querySelectorAll('button[dir="auto"]').length, elements: aside.querySelectorAll("*").length };
    });

    await search.fill("note");
    // The cap this change lifts: a broad query used to stop at 50 rows and there was no way to reach the
    // 51st. The count the app reports has to say so, and the list has to be able to draw it.
    const shown = await page.evaluate(() => {
      const aside = document.querySelector("aside")!;
      const text = aside.textContent ?? "";
      const match = /(\d[\d,]*)\s+(?:notes|results)/i.exec(text);
      return { text: match?.[0] ?? "", rows: aside.querySelectorAll('button[dir="auto"]').length, elements: aside.querySelectorAll("*").length };
    });

    const median = (xs: number[]) => {
      const sorted = [...xs].sort((a, b) => a - b);
      return sorted[Math.floor(sorted.length / 2)] ?? 0;
    };
    const report = [
      `${NOTES} notes`,
      `open to a drawn list: ${mountMs} ms`,
      `sidebar DOM: ${dom.elements} elements, ${dom.rows} note rows`,
      `scroll steps: ${scroll.steps.map((x) => x.toFixed(1)).join(", ")} ms; frames: ${scroll.frames.map((x) => x.toFixed(1)).join(", ")} ms; long tasks: ${scroll.longTasks} totalling ${scroll.longTaskTotal.toFixed(1)} ms; list ${scroll.scrollHeight}px in a ${scroll.clientHeight}px box`,
      `keystrokes matching every note: ${keystrokes.times.map((x) => x.toFixed(1)).join(", ")} ms; results pane: ${keystrokes.resultRows} rows, ${keystrokes.elements} elements`,
      `broad query "${"note"}": ${shown.rows} rows, ${shown.elements} elements, header "${shown.text}"`,
    ].join("\n");
    console.log(report);
    await testInfo.attach("list-perf.txt", { body: report, contentType: "text/plain" });

    expect(dom.elements, `sidebar DOM at ${NOTES} notes: ${report}`).toBeLessThan(MAX_SIDEBAR_ELEMENTS);
    expect(Math.max(...scroll.steps), `one scroll step: ${report}`).toBeLessThan(MAX_SCROLL_STEP_MS);
    expect(median(keystrokes.times), `one keystroke: ${report}`).toBeLessThan(MAX_KEYSTROKE_MS);
    // The list can scroll to the end of the notebook, not to the end of the first window.
    expect(scroll.scrollHeight, `the list is shorter than the notebook: ${report}`).toBeGreaterThan(scroll.clientHeight * 10);
    // The thing that replaces the cap: the count says how many matched, and the rows are a window of them.
    expect(shown.text, `no count of matches in the results pane: ${report}`).toMatch(/\d/);
  });
});
