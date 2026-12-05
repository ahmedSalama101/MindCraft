import { expect, test } from "@playwright/test";
import { writeFile } from "node:fs/promises";
import { goToSection, noteRow, openApp, readWorkspace, scriptDialogs, uniqueTitle, waitForWorkspace } from "./helpers";

/**
 * A plain .md file becomes a note, and two things about that have to be true.
 *
 * 1. A note has a size limit, and a file bigger than it used to be cut at the limit in silence: the end
 *    of the document was gone and nothing said so.
 * 2. The import is a claim about the device, and the note only reaches the device when the autosave's
 *    250ms debounce fires. A tab closed inside that window loses an import the app already showed in the
 *    list - the same window the backup path closed by awaiting its own write.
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

    await goToSection(page, "More");
    const chooserPromise = page.waitForEvent("filechooser");
    await page.getByRole("button", { name: "Import backup or .md file" }).click();
    const chooser = await chooserPromise;
    await chooser.setFiles(path);

    await expect(noteRow(page, title)).toBeVisible();
    await expect(page.getByText(/cut off/)).toBeVisible();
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
        const row = [...document.querySelectorAll("button")].find((b) => (b.textContent ?? "").trim() === name);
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
