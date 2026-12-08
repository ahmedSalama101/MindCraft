import { expect, test } from "@playwright/test";
import { writeFile } from "node:fs/promises";
import {
  goToSection,
  openApp,
  readWorkspace,
  readWorkspaceSummary,
  scriptDialogs,
  uniqueTitle,
  waitForWorkspace,
} from "./helpers";

/**
 * A plain .md file becomes a note, and a note has a size limit.
 *
 * When the file is larger than that limit the import used to cut it at the limit in silence: the end of
 * the document was gone and nothing said so. The person was left believing the whole file had come in.
 */
test.describe("importing a plain markdown file", () => {
  test("a file larger than a note can hold says the end was cut off", async ({ page }, testInfo) => {
    // This was a known defect, on main (a92877f) as well as on the redesign (0c3ca21): importing a
    // 2,000,000-character file froze the page's main thread for the best part of a minute, so the note only
    // reached the device at about 45 s, past this test's 25 s poll and 45 s budget. Measured with one probe on
    // both builds: main, note on the device at 47.2 s with a 46.1 s freeze; redesign, 45.1 s and 44.0 s.
    // It carries no marker now: the import lands inside the budget, so this is an ordinary test of the
    // behaviour, and it goes red again if the freeze comes back.
    scriptDialogs(page);
    await openApp(page);

    const title = uniqueTitle("Oversized markdown");
    // One character over the note limit, so the cut is provable: the note is one shorter than the file.
    const text = `# ${title}\n` + "x".repeat(2_000_000);
    const path = testInfo.outputPath(`${title}.md`);
    await writeFile(path, text, "utf8");

    // The message is watched for rather than queried once: it is a toast, and a toast can come and go
    // between two polls. The record is a flag the page sets the moment the words appear.
    await page.evaluate(() => {
      const w = window as unknown as { __cutSeen?: boolean };
      const check = (text: string) => {
        if (text.includes("cut off")) w.__cutSeen = true;
      };
      w.__cutSeen = false;
      check(document.body.textContent ?? "");
      // Read from the mutation that carried the words, not from the DOM at callback time: a 2 MB note
      // blocks the main thread for seconds, so a callback that re-reads the page can arrive after the
      // toast has already gone, and the message would look like it never appeared.
      new MutationObserver((records) => {
        for (const record of records) {
          if (record.type === "characterData") check(record.target.textContent ?? "");
          else {
            check((record.target as Element).textContent ?? "");
            record.addedNodes.forEach((node) => check(node.textContent ?? ""));
          }
        }
      }).observe(document.body, { subtree: true, childList: true, characterData: true });
    });

    // The claim is about the message and the device, not about a row that a 2 MB note can take a moment to
    // appear in: poll the device, which is the thing the import is actually about.

    await goToSection(page, "More");
    const chooserPromise = page.waitForEvent("filechooser");
    await page.getByRole("button", { name: "Import backup or .md file" }).click();
    const chooser = await chooserPromise;
    await chooser.setFiles(path);

    // The claim is the title and the size, not the body: reading a 2 MB note back out of the page on
    // every poll costs more than the import being waited for. The poll asks for the length, and the
    // opening line proves the file came in from its start.
    await expect
      .poll(async () => (await readWorkspaceSummary(page)).find((note) => note.title === title)?.contentLength ?? -1, {
        message: "the oversized note committed to the device, cut at the note limit",
        timeout: 25_000,
      })
      .toBe(2_000_000);
    const stored = (await readWorkspaceSummary(page)).find((note) => note.title === title)!;
    expect(stored.head.startsWith(`# ${title}`), "the file landed from its first line").toBe(true);
    await expect
      .poll(async () => page.evaluate(() => (window as unknown as { __cutSeen?: boolean }).__cutSeen), {
        message: "the import must say the end was cut off",
        // A 2 MB note can block the page's main thread for ten seconds or more on a slow machine, so the
        // message can be that late. The claim is that it appears, not that it appears quickly.
        timeout: 25_000,
      })
      .toBe(true);
  });
  test("the page stays responsive while a file larger than a note can hold comes in", async ({ page }, testInfo) => {
    // The import used to do the whole job in one task, so the page stopped answering for the length of it:
    // 19 s of blocked main thread for a 2 MB file, measured on this suite's own build. The claim here is not
    // that the note arrives - the test above covers that - but that the page keeps working while it does.
    // A single task over RESPONSIVE_MS is the app freezing in the person's hand.
    const RESPONSIVE_MS = 1_500;
    await page.addInitScript(() => {
      const w = window as unknown as { __longest?: number };
      w.__longest = 0;
      new PerformanceObserver((list) => {
        for (const e of list.getEntries()) {
          w.__longest = Math.max(w.__longest ?? 0, Math.round(e.duration));
        }
      }).observe({ entryTypes: ["longtask"] });
    });
    scriptDialogs(page);
    await openApp(page);

    const title = uniqueTitle("Responsive import");
    const path = testInfo.outputPath(`${title}.md`);
    await writeFile(path, `# ${title}\n` + "x".repeat(2_000_000), "utf8");

    await goToSection(page, "More");
    const chooserPromise = page.waitForEvent("filechooser");
    await page.getByRole("button", { name: "Import backup or .md file" }).click();
    (await chooserPromise).setFiles(path);

    // The page has to answer while the import runs, not after it: the device is polled through the whole
    // thing, and a frozen page cannot answer a poll at all.
    const polls: number[] = [];
    let landed = false;
    for (let i = 0; i < 60 && !landed; i++) {
      const started = Date.now();
      landed = (await readWorkspaceSummary(page)).some((n) => n.title === title);
      polls.push(Date.now() - started);
      if (!landed) await page.waitForTimeout(200);
    }
    expect(landed, "the oversized note reached the device").toBe(true);
    expect(Math.max(...polls), `the page answered every poll during the import (polls ${JSON.stringify(polls)})`).toBeLessThan(2_000);
    const longest = await page.evaluate(() => (window as unknown as { __longest?: number }).__longest ?? 0);
    expect(longest, `the longest single task during the import, in ms`).toBeLessThan(RESPONSIVE_MS);
  });

  test("the imported note is on the device before it is shown in the list", async ({ page }, testInfo) => {
    await page.addInitScript(() => {
      const w = window as unknown as { __writes?: { at: number; titles: string[] }[]; __shownAt?: number | null };
      w.__writes = [];
      w.__shownAt = null;
      const originalPut = IDBObjectStore.prototype.put as (...args: unknown[]) => IDBRequest;
      IDBObjectStore.prototype.put = function (this: IDBObjectStore, ...args: unknown[]) {
        const record = args[0] as { key?: string; value?: { notes?: { title?: string }[] } } | undefined;
        if (record?.key?.startsWith("workspace")) {
          w.__writes!.push({ at: performance.now(), titles: (record.value?.notes ?? []).map((n) => n.title ?? "") });
        }
        return originalPut.apply(this, args);
      } as typeof IDBObjectStore.prototype.put;
    });

    scriptDialogs(page);
    await openApp(page);
    await waitForWorkspace(page, (workspace) => workspace.notes.length > 0, "the first-run notes");

    const title = uniqueTitle("Imported markdown");
    const path = testInfo.outputPath(`${title}.md`);
    await writeFile(path, `# ${title}\n\nimported from a file\n`, "utf8");

    // The list shows the note by its title, so the moment that row exists is the moment the app claimed it.
    await page.evaluate((name: string) => {
      const w = window as unknown as { __shownAt?: number | null };
      const look = () => {
        if (w.__shownAt != null) return;
        const row = [...document.querySelectorAll("button")].find((b) => b.querySelector("span")?.textContent === name);
        if (row) w.__shownAt = performance.now();
      };
      new MutationObserver(look).observe(document.body, { subtree: true, childList: true, characterData: true });
      look();
    }, title);

    await goToSection(page, "More");
    const chooserPromise = page.waitForEvent("filechooser");
    await page.getByRole("button", { name: "Import backup or .md file" }).click();
    (await chooserPromise).setFiles(path);

    await expect
      .poll(async () => page.evaluate(() => (window as unknown as { __shownAt: number | null }).__shownAt), { timeout: 15_000 })
      .not.toBeNull();

    const { writes, shownAt } = await page.evaluate(() => {
      const w = window as unknown as { __writes: { at: number; titles: string[] }[]; __shownAt: number | null };
      return { writes: w.__writes, shownAt: w.__shownAt };
    });
    const before = writes.filter((write) => write.at <= (shownAt as number) && write.titles.includes(title));
    expect(
      before.length,
      `a write holding this note must commit before the note is shown as imported (writes ${JSON.stringify(writes.map((w) => w.titles.length))}, shown at ${shownAt})`,
    ).toBeGreaterThan(0);

    const workspace = await readWorkspace(page);
    expect(workspace.notes.some((note) => note.title === title), "and the device must hold it").toBe(true);
  });
});
