import { expect, test } from "@playwright/test";
import { newNote, openApp, scriptDialogs, uniqueTitle } from "./helpers";

/**
 * An attachment is two writes: the bytes into their own database, then a reference to them in the note.
 *
 * Only the second one is visible. When the first fails, the note must not gain a reference to bytes that
 * are not on the device, and the person must be told: the rejection used to escape unhandled, so the file
 * simply did not appear and nothing said why.
 */
test.describe("attachments", () => {
  test("a file that cannot be stored is reported and never referenced by the note", async ({ page }) => {
    await page.addInitScript(() => {
      const original = IDBObjectStore.prototype.put as (...args: unknown[]) => IDBRequest;
      IDBObjectStore.prototype.put = function (this: IDBObjectStore, ...args: unknown[]) {
        const failing = (window as unknown as { __failFileWrites?: boolean }).__failFileWrites;
        if (failing && this.transaction?.db?.name === "mindcraft-files") {
          throw new DOMException("The quota has been exceeded.", "QuotaExceededError");
        }
        return original.apply(this, args);
      } as typeof IDBObjectStore.prototype.put;
    });

    scriptDialogs(page);
    await openApp(page);

    const title = uniqueTitle("Attachment that cannot be stored");
    await newNote(page, title, `# ${title}\n\n`);
    const body = page.getByPlaceholder(/Start writing/);
    const before = await body.inputValue();

    await page.evaluate(() => {
      (window as unknown as { __failFileWrites?: boolean }).__failFileWrites = true;
    });

    const chooserPromise = page.waitForEvent("filechooser");
    await page.getByRole("button", { name: "Attach file" }).first().click();
    const chooser = await chooserPromise;
    await chooser.setFiles({ name: "big.txt", mimeType: "text/plain", buffer: Buffer.from("bytes that cannot land\n") });

    await expect(page.getByText(/could not be attached/)).toBeVisible();
    expect(await body.inputValue(), "the note must not reference bytes that are not on the device").toBe(before);
  });
});
