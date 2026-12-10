import { expect, test } from "@playwright/test";
import { openApp, reloadApp, workspaceRecordKey } from "./helpers";

/**
 * The tag filter belongs to the notebook, not to one list: a tag picked in Notes filters the bookmarks too.
 * That cuts both ways. The unfiltered notes tree leaves bookmark notes out, so the filtered one must as well,
 * or a filter quietly puts a bookmark back in the list the split was made to keep it out of.
 */
test("a tag filter keeps bookmark notes out of the notes list and shows them under bookmarks", async ({ page }) => {
  await openApp(page);
  const recordKey = await workspaceRecordKey(page);
  await page.evaluate(async ({ recordKey }) => {
    const db = await new Promise<IDBDatabase>((resolve, reject) => {
      const request = indexedDB.open("mindcraft");
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
    const workspace = await new Promise<{ notes: unknown[]; folders: string[] }>((resolve, reject) => {
      const get = db.transaction("docs", "readonly").objectStore("docs").get(recordKey);
      get.onsuccess = () => resolve((get.result as { value?: { notes: unknown[]; folders: string[] } })?.value ?? { notes: [], folders: [] });
      get.onerror = () => reject(get.error);
    });
    const now = Date.now();
    workspace.notes.push({ id: `tf${now}a`, title: "Filtered note", folder: "", content: "---\ntags: [demo]\n---\n\n# Filtered note\n\nbody\n", created: now, updated: now });
    workspace.notes.push({ id: `tf${now}b`, title: "Filtered bookmark", folder: "Bookmarks", content: "---\ntags: [demo]\nurl: https://example.com/filter\n---\n\n# Filtered bookmark\n\nbody\n", created: now, updated: now });
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction("docs", "readwrite");
      tx.objectStore("docs").put({ key: recordKey, value: workspace });
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
    db.close();
  }, { recordKey });
  await reloadApp(page);

  // The chip in the TAGS section at the foot of the pane, not a tag drawn on a row.
  await page.locator("aside").getByRole("button", { name: /^#demo/ }).last().click();
  await expect(page.getByText("Filtered note"), "the tagged note is in the filtered list").toBeVisible();
  await expect(page.getByText("Filtered bookmark"), "a bookmark is not a note, filtered or not").toHaveCount(0);

  await page.getByRole("button", { name: "Bookmarks", exact: true }).first().click();
  await expect(page.getByText("Filtered bookmark"), "and it is where it belongs, under the same filter").toBeVisible();
});
