import { expect, test } from "@playwright/test";
import { newNote, openApp, readStoredFiles, readWorkspace, scriptDialogs, uniqueTitle, waitForWorkspace } from "./helpers";

/**
 * An attachment is two writes: the bytes into their own database, then a reference to them in the note.
 *
 * Only the second one is visible. When the first fails, the note must not gain a reference to bytes that
 * are not on the device, and the person must be told: the rejection used to escape unhandled, so the file
 * simply did not appear and nothing said why.
 */
test.describe("attachments", () => {
  test("a screenshot pasted into the editor is attached to the note", async ({ page }) => {
    // The gesture the plan names: on a phone the file picker is three taps away, and a screenshot is
    // already on the clipboard. Paste and drop both hand the editor a File, and neither was handled.
    scriptDialogs(page);
    await openApp(page);
    const title = uniqueTitle("Pasted screenshot");
    await newNote(page, title, `# ${title}\n\nbefore\n`);

    const body = page.getByPlaceholder(/Start writing/);
    await body.click();
    await body.evaluate((el) => {
      const transfer = new DataTransfer();
      transfer.items.add(new File([new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10])], "shot.png", { type: "image/png" }));
      el.dispatchEvent(new ClipboardEvent("paste", { clipboardData: transfer, bubbles: true, cancelable: true }));
    });

    await waitForWorkspace(
      page,
      (workspace) => workspace.notes.some((note) => note.title === title && /!\[\]\(attach:[A-Za-z0-9_-]+\)/.test(note.content)),
      "the pasted screenshot referenced from the note",
    );
    const files = await readStoredFiles(page);
    expect(files.map((f) => f.name), "the bytes are on the device, not only the reference").toContain("shot.png");
    // And the note holds a reference to a file that exists: the same id, not a dangling one.
    const workspace = await readWorkspace(page);
    const note = workspace.notes.find((n) => n.title === title);
    const referenced = note?.content.match(/attach:([A-Za-z0-9_-]+)/)?.[1];
    expect(referenced, "the note references a stored file").toBeTruthy();
    expect(files.map((f) => f.id)).toContain(referenced);
  });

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
