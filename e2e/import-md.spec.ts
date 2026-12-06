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
      w.__cutSeen = document.body.innerText.includes("cut off");
      new MutationObserver(() => {
        if (document.body.innerText.includes("cut off")) w.__cutSeen = true;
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
  test("the imported note is on the device before it is shown in the list", async ({ page }, testInfo) => {
    await page.addInitScript(() => {
      const w = window as unknown as { __writes?: { at: number; titles: string[] }[]; __shownAt?: number | null };
      w.__writes = [];
      w.__shownAt = null;
      const originalPut = IDBObjectStore.prototype.put as (...args: unknown[]) => IDBRequest;
      IDBObjectStore.prototype.put = function (this: IDBObjectStore, ...args: unknown[]) {
        const record = args[0] as { key?: string; value?: { notes?: { title?: string }[] } } | undefined;
        if (record?.key === "workspace") {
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
