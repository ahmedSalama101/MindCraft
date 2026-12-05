import { expect, test } from "@playwright/test";
import { goToSection, newNote, openApp, uniqueTitle, waitForWorkspace } from "./helpers";

/**
 * The graph's node list is derived from every note's content, and it is only built while the graph tab
 * is on screen: that is what keeps a keystroke on the notes tab from rescanning the whole workspace.
 *
 * A gated derived value has one way to go wrong that a person would see: it comes back stale. So this
 * asserts the outcome after the gate has been closed and reopened, with a note written while it was
 * closed - the graph must show the workspace as it is now, not as it was when the tab was last open.
 *
 * It fails on a build that returns a cached list instead of recomputing when the tab is opened again.
 */
test("the graph still draws every note after switching away and back", async ({ page }) => {
  await openApp(page);
  await waitForWorkspace(page, (workspace) => workspace.notes.length > 0, "the seeded notes committed to the device");
  const seeded = await page.evaluate(async () => {
    const db = await new Promise<IDBDatabase>((resolve, reject) => {
      const request = indexedDB.open("mindcraft");
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
    try {
      const value = await new Promise<{ notes: unknown[] } | undefined>((resolve, reject) => {
        const get = db.transaction("docs", "readonly").objectStore("docs").get("workspace");
        get.onsuccess = () => resolve((get.result as { value?: { notes: unknown[] } } | undefined)?.value);
        get.onerror = () => reject(get.error);
      });
      return value?.notes.length ?? 0;
    } finally {
      db.close();
    }
  });

  const countLine = page.getByText(/\d+ of \d+ notes/);

  await goToSection(page, "Graph");
  await expect(countLine).toHaveText(new RegExp(`^${seeded} of ${seeded} notes`));
  await expect(page.locator("canvas")).toBeVisible();

  // Write while the graph is closed, which is when its node list is not being built.
  await goToSection(page, "Notes");
  const title = uniqueTitle("Graph after switch");
  await newNote(page, title, "a note written while the graph was closed");

  await goToSection(page, "Graph");
  await expect(countLine).toHaveText(new RegExp(`^${seeded + 1} of ${seeded + 1} notes`));
  await expect(page.locator("canvas")).toBeVisible();
});
