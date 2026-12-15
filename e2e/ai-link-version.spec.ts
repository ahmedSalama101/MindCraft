import { expect, test, type Page } from "@playwright/test";
import { goToSection, openApp, readWorkspace, seedNote, waitForWorkspace, workspaceRecordKey } from "./helpers";

/**
 * The third way an assistant edit reaches a note: adding a "See also" link from the related list in the AI
 * panel's Note tools tab.
 *
 * Inserting text and adding tags record a version first and refuse when the note moved under the panel. This
 * one went through patch(), which runs an undoable command but records no version, so an assistant edit could
 * land with no way back to what the note said before it. The panel path is where the gap was, so the panel
 * path is what this drives; the note's own sheet is covered by the same guard but already kept a version
 * through the editor's own change path.
 *
 * The related list is computed locally, so no model is stubbed or contacted.
 */
const A = "The budget is fixed for the quarter and the client team owns the timeline.\n";
const B = "The client team owns the timeline, and the budget is fixed for the quarter.\n";

/** The revision log for one note, read out of the device the way the app stores it. */
async function revisionsOf(page: Page, noteId: string): Promise<{ content: string }[]> {
  return page.evaluate(async (id: string) => {
    const db = await new Promise<IDBDatabase>((resolve, reject) => {
      const request = indexedDB.open("mindcraft");
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
    try {
      return await new Promise<{ content: string }[]>((resolve, reject) => {
        const tx = db.transaction("docs", "readonly");
        const get = tx.objectStore("docs").get(`revisions:${id}`);
        get.onsuccess = () =>
          resolve(((get.result as { value?: { revisions?: { content: string }[] } } | undefined)?.value?.revisions) ?? []);
        get.onerror = () => reject(get.error);
      });
    } finally {
      db.close();
    }
  }, noteId);
}

test("a link the assistant adds from the panel keeps the version from before it", async ({ page }) => {
  await openApp(page);
  await seedNote(page, "Budget", A);
  await seedNote(page, "Timeline", B);
  await waitForWorkspace(page, (w) => w.notes.some((n) => n.title === "Timeline"), "the second note");
  const budget = (await readWorkspace(page)).notes.find((n) => n.title === "Budget")!;
  expect(await revisionsOf(page, budget.id), "nothing recorded before the link").toHaveLength(0);

  await goToSection(page, "ai");
  await page.getByRole("button", { name: "Note tools", exact: true }).click();
  await page.getByLabel("Choose a note").selectOption(budget.id);

  const link = page.getByRole("button", { name: "Link", exact: true }).first();
  await expect(link, "the related list offers the other note").toBeVisible();
  await link.click();

  await waitForWorkspace(
    page,
    (w) => (w.notes.find((n) => n.id === budget.id)?.content ?? "").includes("See also: [[Timeline]]"),
    "the link in the note",
  );

  const versions = await revisionsOf(page, budget.id);
  expect(versions.length, "a version was kept before the link was written").toBeGreaterThan(0);
  expect(versions[0].content).toBe(A);
});

/** Changes a note in the store behind the app's back, the way another tab would. */
async function changeUnderTheApp(page: Page, noteId: string, content: string): Promise<void> {
  const key = await workspaceRecordKey(page);
  await page.evaluate(
    async ({ key, noteId, content }) => {
      const db = await new Promise<IDBDatabase>((resolve, reject) => {
        const request = indexedDB.open("mindcraft");
        request.onsuccess = () => resolve(request.result);
        request.onerror = () => reject(request.error);
      });
      await new Promise<void>((resolve, reject) => {
        const tx = db.transaction("docs", "readwrite");
        const store = tx.objectStore("docs");
        const get = store.get(key);
        get.onsuccess = () => {
          const value = (get.result as { value?: { notes?: { id: string; content: string; updated: number }[] } } | undefined)?.value;
          const note = value?.notes?.find((n) => n.id === noteId);
          if (value && note) {
            note.content = content;
            note.updated = note.updated + 1000;
            store.put({ key, value });
          }
        };
        tx.oncomplete = () => resolve();
        tx.onerror = () => reject(tx.error);
        tx.onabort = () => reject(tx.error);
      });
      db.close();
    },
    { key, noteId, content },
  );
}

test("a link added after the note changed underneath is refused, and the refusal is visible", async ({ page }) => {
  await openApp(page);
  await seedNote(page, "Budget", A);
  await seedNote(page, "Timeline", B);
  await waitForWorkspace(page, (w) => w.notes.some((n) => n.title === "Timeline"), "the second note");
  const budget = (await readWorkspace(page)).notes.find((n) => n.title === "Budget")!;

  await goToSection(page, "ai");
  await page.getByRole("button", { name: "Note tools", exact: true }).click();
  await page.getByLabel("Choose a note").selectOption(budget.id);
  const link = page.getByRole("button", { name: "Link", exact: true }).first();
  await expect(link, "the related list offers the other note").toBeVisible();

  // The panel is looking at the note as it was; the note moves underneath it, as another tab's edit would.
  await changeUnderTheApp(page, budget.id, "The budget moved to next quarter.\n");
  await link.click();

  await expect(page.getByText(/This note changed while the AI was working/), "the refusal is on screen").toBeVisible();
  const stored = (await readWorkspace(page)).notes.find((n) => n.id === budget.id)!;
  expect(stored.content, "nothing was written").not.toContain("See also");
  // A version is written before the change is attempted, the same order inserting text and adding tags use,
  // so one exists here too - it holds the text from before, which is exactly what it should hold.
  const versions = await revisionsOf(page, budget.id);
  for (const version of versions) expect(version.content).not.toContain("See also");
});
