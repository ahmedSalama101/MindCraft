import { expect, test } from "@playwright/test";
import { goToSection, openApp, readWorkspace, scriptDialogs, waitForDialogs } from "./helpers";

/**
 * "Erase all data on this device" is the one action that has to work completely or say it did not.
 *
 * Every step used to be swallowed and the page reloaded whatever happened, so a purge that half worked
 * looked exactly like one that worked: the app came back with some notes still there and nothing said so.
 */
test.describe("erase all data", () => {
  test("a purge that could not finish says what is still on the device instead of reloading", async ({ page }) => {
    // The note documents cannot be cleared. Everything else still can, so this is a half-done purge.
    await page.addInitScript(() => {
      const original = IDBObjectStore.prototype.clear as () => IDBRequest;
      IDBObjectStore.prototype.clear = function (this: IDBObjectStore) {
        const failing = (window as unknown as { __failClear?: boolean }).__failClear;
        if (failing && this.transaction?.db?.name === "mindcraft") {
          throw new DOMException("The operation failed for reasons unrelated to the database itself.", "UnknownError");
        }
        return original.apply(this);
      } as typeof IDBObjectStore.prototype.clear;
    });

    const dialogs = scriptDialogs(page);
    await openApp(page);
    await expect(page.getByRole("button", { name: "New note", exact: true })).toBeVisible();

    await page.evaluate(() => {
      (window as unknown as { __failClear?: boolean }).__failClear = true;
    });

    await goToSection(page, "More");
    await page.getByRole("button", { name: "Erase all data on this device" }).click();

    await waitForDialogs(dialogs, 2);
    const report = dialogs.messages[dialogs.messages.length - 1];
    expect(report, `the purge must say what it could not erase: ${report}`).toContain("Not everything could be erased");

    // No reload: the app is still the one that ran the purge, and the report is still on screen.
    await expect(page.getByRole("button", { name: "New note", exact: true })).toBeVisible();
    const workspace = await readWorkspace(page);
    expect(workspace.notes.length, "the notes that could not be erased are still there, which is what the report says").toBeGreaterThan(0);
  });
});
