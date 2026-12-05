import { expect, test } from "@playwright/test";
import { attachFile, goToSection, newNote, openApp, readWorkspace, scriptDialogs, uniqueTitle, waitForDialogs } from "./helpers";

/**
 * "Erase all data on this device" is the one action that has to work completely or say it did not, and
 * what it says has to be read off the device rather than off the list of steps that threw.
 *
 * The two failures here are different in kind:
 *  1. something really is left (the attached bytes could not be cleared), so the person must be told and
 *     the app must not reload over the report;
 *  2. the step that threw had already removed its data (clearAllStored deletes the workspace document
 *     before the database clear that follows it fails), so naming "the note documents" would be a false
 *     claim about the one thing the person is asking about.
 */
test.describe("erase all data", () => {
  test("a purge that could not finish says what is still on the device instead of reloading", async ({ page }) => {
    // The attached bytes cannot be cleared. Everything else still can, so this is a half-done purge with
    // something real left behind.
    await page.addInitScript(() => {
      const original = IDBObjectStore.prototype.clear as () => IDBRequest;
      IDBObjectStore.prototype.clear = function (this: IDBObjectStore) {
        const failing = (window as unknown as { __failFilesClear?: boolean }).__failFilesClear;
        if (failing && this.transaction?.db?.name === "mindcraft-files") {
          throw new DOMException("The operation failed for reasons unrelated to the database itself.", "UnknownError");
        }
        return original.apply(this);
      } as typeof IDBObjectStore.prototype.clear;
    });

    const dialogs = scriptDialogs(page);
    await openApp(page);
    const title = uniqueTitle("Purge with a file");
    await newNote(page, title, `# ${title}\n\n`);
    await attachFile(page, { name: "kept.txt", mimeType: "text/plain", buffer: Buffer.from("bytes that stay\n") });

    await page.evaluate(() => {
      (window as unknown as { __failFilesClear?: boolean }).__failFilesClear = true;
    });

    await goToSection(page, "More");
    await page.getByRole("button", { name: "Erase all data on this device" }).click();

    await waitForDialogs(dialogs, 2);
    const report = dialogs.messages[dialogs.messages.length - 1];
    expect(report, `the purge must say what it could not erase: ${report}`).toContain("could be erased");
    expect(report, `the report must name the files that are really still there: ${report}`).toContain("attached file");
    // No reload: the report is the only thing that tells the person what is left.
    await expect(page.getByRole("button", { name: "New note", exact: true })).toBeVisible();
    // And the list must agree with the device: the note the purge removed must be gone from it, not still
    // sitting there under a header that counts it.
    await expect(page.getByRole("button", { name: title, exact: true })).toHaveCount(0);
    expect((await readWorkspace(page)).notes.some((note) => note.title === title), "the device has no such note").toBe(false);
  });

  test("a purge that did not finish does not leave every later save refused", async ({ page }) => {
    // The purge gives up on purpose here (the attached bytes cannot be cleared), so the person stays in the
    // app and can try again. That only works if the purge flag is cleared on the path that reports the
    // failure: it used to stay set, and every write for the rest of the session was silently dropped while
    // the header kept saying nothing was happening.
    await page.addInitScript(() => {
      const original = IDBObjectStore.prototype.clear as () => IDBRequest;
      IDBObjectStore.prototype.clear = function (this: IDBObjectStore) {
        const failing = (window as unknown as { __failFilesClear?: boolean }).__failFilesClear;
        if (failing && this.transaction?.db?.name === "mindcraft-files") {
          throw new DOMException("The operation failed for reasons unrelated to the database itself.", "UnknownError");
        }
        return original.apply(this);
      } as typeof IDBObjectStore.prototype.clear;
    });

    const dialogs = scriptDialogs(page);
    await openApp(page);
    const kept = uniqueTitle("Purge that gave up");
    await newNote(page, kept, `# ${kept}\n\n`);
    await attachFile(page, { name: "stuck.txt", mimeType: "text/plain", buffer: Buffer.from("stays behind\n") });

    await page.evaluate(() => {
      (window as unknown as { __failFilesClear?: boolean }).__failFilesClear = true;
    });

    await goToSection(page, "More");
    await page.getByRole("button", { name: "Erase all data on this device" }).click();
    await waitForDialogs(dialogs, 2);
    expect(dialogs.messages[dialogs.messages.length - 1]).toContain("could be erased");

    // The page is still the same page, and writing has to work again: this note is created after the purge
    // gave up, and newNote waits for it to be on the device.
    const after = uniqueTitle("Written after the failed purge");
    await goToSection(page, "Notes");
    await newNote(page, after, `# ${after}\n\nthis must reach the device\n`);
    await expect(page.getByText("Saved", { exact: true })).toBeVisible();
  });

  test("the report names what is still on the device, not the step that threw", async ({ page }) => {
    // clearAllStored deletes the workspace document first, and only then does the database clear fail.
    // The notes are gone at that point, so naming "the note documents" in the report is a false claim.
    await page.addInitScript(() => {
      const original = IDBObjectStore.prototype.clear as () => IDBRequest;
      IDBObjectStore.prototype.clear = function (this: IDBObjectStore) {
        if ((window as unknown as { __failClear?: boolean }).__failClear && this.transaction?.db?.name === "mindcraft") {
          throw new DOMException("The operation failed for reasons unrelated to the database itself.", "UnknownError");
        }
        return original.apply(this);
      } as typeof IDBObjectStore.prototype.clear;
    });

    const dialogs = scriptDialogs(page);
    await openApp(page);
    const title = uniqueTitle("Purge that removed the notes");
    await newNote(page, title, `# ${title}\n\nthis must not survive the purge\n`);

    await page.evaluate(() => {
      (window as unknown as { __failClear?: boolean }).__failClear = true;
    });

    // A marker that only exists in this page's memory: if it is gone afterwards, the page reloaded.
    await page.evaluate(() => {
      (window as unknown as { __beforePurge?: boolean }).__beforePurge = true;
    });

    await goToSection(page, "More");
    await page.getByRole("button", { name: "Erase all data on this device" }).click();
    await waitForDialogs(dialogs, 1);
    await page.waitForTimeout(1500);

    const reloaded = await page.evaluate(() => (window as unknown as { __beforePurge?: boolean }).__beforePurge === undefined);
    expect(reloaded, "with nothing left on the device the purge must finish the way a clean one does: reload").toBe(true);

    const after = dialogs.messages.slice(1);
    for (const message of after) {
      expect(message, `the report must not name documents the purge already removed: ${message}`).not.toContain("note documents");
    }
    // The claim the report makes is about the device, so the device is what decides it: the note is gone.
    const workspace = await readWorkspace(page);
    expect(
      workspace.notes.some((note) => note.title === title),
      "the note the purge removed must not be on the device afterwards",
    ).toBe(false);
  });
});
