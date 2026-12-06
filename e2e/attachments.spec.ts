import { expect, test } from "@playwright/test";
import { newNote, openApp, readStoredFiles, readWorkspace, scriptDialogs, uniqueTitle, waitForWorkspace , openEditorMenu } from "./helpers";

/**
 * An attachment is two writes: the bytes into their own database, then a reference to them in the note.
 *
 * Only the second one is visible. When the first fails, the note must not gain a reference to bytes that
 * are not on the device, and the person must be told: the rejection used to escape unhandled, so the file
 * simply did not appear and nothing said why.
 */
test.describe("attachments", () => {
  test("a paste that carries text and a file keeps both", async ({ page }) => {
    // Copying from a document or a chat app gives text and an image together. Taking the paste over
    // whenever a file was present threw the text away.
    scriptDialogs(page);
    await openApp(page);
    const title = uniqueTitle("Mixed clipboard");
    await newNote(page, title, `# ${title}\n\n`);

    const body = page.getByPlaceholder(/Start writing/);
    await body.click();
    await page.evaluate(() => {
      const transfer = new DataTransfer();
      transfer.setData("text/plain", "pasted words");
      transfer.items.add(new File([new Uint8Array([137, 80, 78, 71])], "mixed.png", { type: "image/png" }));
      const target = document.querySelector("textarea")!;
      target.dispatchEvent(new ClipboardEvent("paste", { clipboardData: transfer, bubbles: true, cancelable: true }));
    });

    await waitForWorkspace(
      page,
      (workspace) => workspace.notes.some((note) => note.title === title && /attach:[A-Za-z0-9_-]+/.test(note.content)),
      "the file from a mixed paste, attached",
    );
    // The text is the browser's own paste, so it lands where the caret was; the attachment follows it.
    const workspace = await readWorkspace(page);
    const note = workspace.notes.find((n) => n.title === title);
    expect(note?.content, "the text from the same clipboard must not be thrown away").toContain("pasted words");
  });

  test("a file over the limit is named, and the file beside it still attaches", async ({ page }) => {
    scriptDialogs(page);
    await openApp(page);
    const title = uniqueTitle("One file too large");
    await newNote(page, title, `# ${title}\n\n`);

    const body = page.getByPlaceholder(/Start writing/);
    await body.click();
    await page.evaluate(() => {
      const transfer = new DataTransfer();
      // 11 MB is over the 10 MB a single file may be; the small one beside it is not.
      transfer.items.add(new File([new Uint8Array(11 * 1024 * 1024)], "huge.mov", { type: "video/quicktime" }));
      transfer.items.add(new File([new Uint8Array([137, 80, 78, 71])], "small.png", { type: "image/png" }));
      const target = document.querySelector("textarea")!;
      target.dispatchEvent(new ClipboardEvent("paste", { clipboardData: transfer, bubbles: true, cancelable: true }));
    });

    await waitForWorkspace(
      page,
      (workspace) => workspace.notes.some((note) => note.title === title && /attach:[A-Za-z0-9_-]+/.test(note.content)),
      "the file that fits, attached",
    );
    const stored = await readStoredFiles(page);
    expect(stored.map((f) => f.name), "the file over the limit is not stored").not.toContain("huge.mov");
    expect(stored.map((f) => f.name), "the file beside it is").toContain("small.png");
    // And the person is told which file, and why.
    await expect(page.getByText(/huge\.mov/)).toBeVisible();
  });

  test("undo takes the attachment reference back out, and leaves the bytes where they are", async ({ page }) => {
    // Through the command layer, so the reference is one more thing Undo can take back with everything
    // else. The bytes stay: they are unreferenced, not lost, and removing them is how an undo would turn
    // into data loss.
    scriptDialogs(page);
    await openApp(page);
    const title = uniqueTitle("Undo an attachment");
    await newNote(page, title, `# ${title}\n\nbefore\n`);

    const body = page.getByPlaceholder(/Start writing/);
    await body.click();
    await page.evaluate(() => {
      const transfer = new DataTransfer();
      transfer.items.add(new File([new Uint8Array([137, 80, 78, 71])], "undo.png", { type: "image/png" }));
      const target = document.querySelector("textarea")!;
      target.dispatchEvent(new ClipboardEvent("paste", { clipboardData: transfer, bubbles: true, cancelable: true }));
    });
    await waitForWorkspace(
      page,
      (workspace) => workspace.notes.some((note) => note.title === title && /attach:[A-Za-z0-9_-]+/.test(note.content)),
      "the reference in the note",
    );

    // The autosave's "Saved" lands a moment after the paste and re-renders the toolbar; clicking through
    // that re-render loses the click, which is what made this look like a broken undo.
    await expect(page.getByText("Saved", { exact: true })).toBeVisible();
    await page.waitForTimeout(300);
    // Through the command palette, which is where undo actually lives: the only Undo button on screen is
    // the one in the toast bar, and a successful attach shows no toast.
    // The keyboard binding, from outside the textarea: inside it the browser's own undo owns the key.
    await page.locator("body").click({ position: { x: 5, y: 5 } });
    await page.keyboard.press("Control+z");
    await waitForWorkspace(
      page,
      (workspace) => workspace.notes.some((note) => note.title === title && !/attach:/.test(note.content)),
      "the note without the reference, after undo",
    );
    expect((await readStoredFiles(page)).map((f) => f.name), "the bytes are unreferenced, not gone").toContain("undo.png");
  });

  test("a successful attach says so, and puts Undo where it can be tapped", async ({ page }) => {
    // The attach used to succeed in silence. Undo existed, but only in the command palette and on a keyboard
    // binding, and a phone has neither in reach: nothing on the screen offered to take the reference back.
    scriptDialogs(page);
    await openApp(page);
    // Nothing has been done on this device yet, so there is nothing to take back and the bar says so by
    // not offering the button at all.
    await expect(page.getByRole("button", { name: "Undo last change" })).toHaveCount(0);

    const title = uniqueTitle("Undo on screen");
    await newNote(page, title, `# ${title}\n\nbefore\n`);

    const body = page.getByPlaceholder(/Start writing/);
    await body.click();
    await page.evaluate(() => {
      const transfer = new DataTransfer();
      transfer.items.add(new File([new Uint8Array([137, 80, 78, 71])], "onscreen.png", { type: "image/png" }));
      const target = document.querySelector("textarea")!;
      target.dispatchEvent(new ClipboardEvent("paste", { clipboardData: transfer, bubbles: true, cancelable: true }));
    });
    await waitForWorkspace(
      page,
      (workspace) => workspace.notes.some((note) => note.title === title && /attach:[A-Za-z0-9_-]+/.test(note.content)),
      "the reference in the note",
    );

    // Two ways to take it back, both on screen: the toast that says what happened, and the editor's bar.
    await expect(page.getByText("Attachment added", { exact: true })).toBeVisible();
    const toastUndo = page.getByRole("button", { name: "Undo", exact: true });
    await expect(toastUndo, "the toast carries Undo").toBeVisible();
    const barUndo = page.getByRole("button", { name: "Undo last change" });
    await expect(barUndo, "the editor's bar offers it too").toBeVisible();

    // The autosave's "Saved" lands a moment after the paste and re-renders the bar; clicking through that
    // re-render loses the click, which is what made this look like a broken undo before.
    await expect(page.getByText("Saved", { exact: true })).toBeVisible();
    await page.waitForTimeout(300);
    await barUndo.click();
    await waitForWorkspace(
      page,
      (workspace) => workspace.notes.some((note) => note.title === title && !/attach:/.test(note.content)),
      "the note without the reference, after the bar's Undo",
    );
    expect((await readStoredFiles(page)).map((f) => f.name), "the bytes are unreferenced, not gone").toContain("onscreen.png");
  });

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

    await openEditorMenu(page);
    const chooserPromise = page.waitForEvent("filechooser");
    await page.getByRole("button", { name: "Attach file", exact: true }).click();
    const chooser = await chooserPromise;
    await chooser.setFiles({ name: "big.txt", mimeType: "text/plain", buffer: Buffer.from("bytes that cannot land\n") });

    await expect(page.getByText(/could not be attached/)).toBeVisible();
    expect(await body.inputValue(), "the note must not reference bytes that are not on the device").toBe(before);
  });
});
