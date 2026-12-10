import { expect, test } from "@playwright/test";
import { answerConfirm, attachFile, goToSection, newNote, openApp, readWorkspace, scriptDialogs, uniqueTitle, waitForDialogs, waitForReady } from "./helpers";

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
  test("a purge with nothing left to report reloads, and leaves no version records behind", async ({ page }) => {
    // The other side of the report: when the device really is empty the page reloads into a fresh app.
    // This is also what proves the version records are part of the purge and not just part of the report:
    // the note below has one, and after a clean purge the store holds no `revisions:` key at all.
    const dialogs = scriptDialogs(page);
    await openApp(page);
    const title = uniqueTitle("Clean purge");
    await newNote(page, title, `# ${title}\n\nthis goes away\n`);

    await page.evaluate(() => {
      (window as unknown as { __beforePurge?: boolean }).__beforePurge = true;
    });

    await goToSection(page, "More");
    await page.getByRole("button", { name: "Erase all data on this device" }).click();
    await answerConfirm(page, "Erase everything");
    await page.waitForTimeout(2000);

    const reloaded = await page.evaluate(() => (window as unknown as { __beforePurge?: boolean }).__beforePurge === undefined);
    expect(reloaded, "a clean purge reloads").toBe(true);
    expect(dialogs.messages.length, "a clean purge says nothing after the confirmation").toBe(0);
    const survivors = await page.evaluate(async () => {
      const db = await new Promise<IDBDatabase>((resolve, reject) => {
        const open = indexedDB.open("mindcraft");
        open.onsuccess = () => resolve(open.result);
        open.onerror = () => reject(open.error);
      });
      const keys = await new Promise<IDBValidKey[]>((resolve, reject) => {
        const get = db.transaction("docs", "readonly").objectStore("docs").getAllKeys();
        get.onsuccess = () => resolve(get.result);
        get.onerror = () => reject(get.error);
      });
      db.close();
      return keys.map(String);
    });
    expect(survivors.filter((k) => k.startsWith("revisions:"))).toEqual([]);
  });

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
    await answerConfirm(page, "Erase everything");

    await waitForDialogs(dialogs, 1);
    const report = dialogs.messages[dialogs.messages.length - 1];
    expect(report, `the purge must say what it could not erase: ${report}`).toContain("could be erased");
    expect(report, `the report must name the files that are really still there: ${report}`).toContain("attached file");
    // No reload: the report is the only thing that tells the person what is left.
    await waitForReady(page);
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
    await answerConfirm(page, "Erase everything");
    await waitForDialogs(dialogs, 1);
    expect(dialogs.messages[dialogs.messages.length - 1]).toContain("could be erased");

    // The page is still the same page, and writing has to work again: this note is created after the purge
    // gave up, and newNote waits for it to be on the device.
    const after = uniqueTitle("Written after the failed purge");
    await goToSection(page, "Notes");
    await newNote(page, after, `# ${after}\n\nthis must reach the device\n`);
    await expect(page.getByText("Saved", { exact: true })).toBeVisible();
  });

  test("a purge that leaves version history behind says so", async ({ page }) => {
    // Version history is one `revisions:<id>` record per note in the same store as the notes, and it holds
    // the note's text. A purge that fails on that store leaves the text behind while the list of notes is
    // gone, so the device is not empty and the report has to say what is still on it.
    await page.addInitScript(() => {
      const original = IDBObjectStore.prototype.clear as () => IDBRequest;
      IDBObjectStore.prototype.clear = function (this: IDBObjectStore) {
        if ((window as unknown as { __failDocsClear?: boolean }).__failDocsClear && this.transaction?.db?.name === "mindcraft") {
          throw new DOMException("The operation failed for reasons unrelated to the database itself.", "UnknownError");
        }
        return original.apply(this);
      } as typeof IDBObjectStore.prototype.clear;
    });

    const dialogs = scriptDialogs(page);
    await openApp(page);
    const title = uniqueTitle("Purge with versions");
    await newNote(page, title, `# ${title}\n\ntext that is also in a version\n`);

    // A version record, written the way the app writes one, so the purge has something to leave behind.
    await page.evaluate(async () => {
      const db = await new Promise<IDBDatabase>((resolve, reject) => {
        const open = indexedDB.open("mindcraft");
        open.onsuccess = () => resolve(open.result);
        open.onerror = () => reject(open.error);
      });
      await new Promise<void>((resolve, reject) => {
        const tx = db.transaction("docs", "readwrite");
        tx.objectStore("docs").put({
          key: "revisions:abc12345",
          value: { schemaVersion: 1, noteId: "abc12345", revisions: [{ at: 1, title: "old", content: "text kept in a version" }] },
        });
        tx.oncomplete = () => resolve();
        tx.onerror = () => reject(tx.error);
      });
      db.close();
    });

    await page.evaluate(() => {
      (window as unknown as { __failDocsClear?: boolean }).__failDocsClear = true;
      (window as unknown as { __beforePurge?: boolean }).__beforePurge = true;
    });

    await goToSection(page, "More");
    await page.getByRole("button", { name: "Erase all data on this device" }).click();
    await answerConfirm(page, "Erase everything");
    await waitForDialogs(dialogs, 1);
    const report = dialogs.messages[dialogs.messages.length - 1];
    expect(report, `the report must name the versions that are still there: ${report}`).toContain("saved version");
    const reloaded = await page.evaluate(() => (window as unknown as { __beforePurge?: boolean }).__beforePurge === undefined);
    expect(reloaded, "the report is the only thing that says what is left, so the page must not reload").toBe(false);
  });

  test("the report names what is still on the device, not the step that threw", async ({ page }) => {
    // clearAllStored deletes the workspace document first, and only then does the database clear fail.
    // The notes are gone from the list at that point, so naming "the note documents" in the list of what
    // is left would be a false claim. The version records are not gone, though: they live in the same
    // store, they hold the note's text, and this test is what showed the old code reloading as if the
    // device were empty while a note's text was still in one of them.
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
    await answerConfirm(page, "Erase everything");
    await waitForDialogs(dialogs, 1);

    const report = dialogs.messages[dialogs.messages.length - 1];
    const list = report.split("The step that failed")[0];
    expect(list, `the list of what is left must not name documents the purge already removed: ${report}`).not.toContain("note documents");
    expect(list, `the list must name what really survived: ${report}`).toContain("saved version");
    const reloaded = await page.evaluate(() => (window as unknown as { __beforePurge?: boolean }).__beforePurge === undefined);
    expect(reloaded, "the report is the only thing that says what is left, so the page must not reload").toBe(false);

    // The claim is about the device, so the device decides it: the note's text is still in a version record.
    const survivors = await page.evaluate(async () => {
      const db = await new Promise<IDBDatabase>((resolve, reject) => {
        const open = indexedDB.open("mindcraft");
        open.onsuccess = () => resolve(open.result);
        open.onerror = () => reject(open.error);
      });
      const keys = await new Promise<IDBValidKey[]>((resolve, reject) => {
        const get = db.transaction("docs", "readonly").objectStore("docs").getAllKeys();
        get.onsuccess = () => resolve(get.result);
        get.onerror = () => reject(get.error);
      });
      db.close();
      return keys.map(String).filter((k) => k.startsWith("revisions:"));
    });
    expect(survivors.length, "a version record is what the report is counting").toBeGreaterThan(0);
  });
});
