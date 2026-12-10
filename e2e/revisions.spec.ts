import { expect, test } from "@playwright/test";
import { newNote, openApp, openEditorMenu, openNote, reloadApp, scriptDialogs, uniqueTitle, waitForWorkspace, expectBodyText, expectBodyWords } from "./helpers";

/**
 * Restoring a version is only safe because the text being replaced is itself saved as a version first.
 *
 * That is what makes restore a two-way door. If the snapshot write fails, the door is one-way: the
 * version on screen exists nowhere else, so replacing the note destroys it, and a toast that says the
 * version was restored hides the loss. Here the storage layer really refuses the revision write, so
 * what is asserted is the app's behaviour, not a mock's.
 */
test.describe("version history", () => {
  test("a restore whose snapshot cannot be saved leaves the note exactly as it is", async ({ page }) => {
    // Refuse only the revision-log writes. Everything else still lands, so the note on the device is
    // evidence: if the restore went ahead, the replaced text is what the device holds.
    await page.addInitScript(() => {
      const original = IDBObjectStore.prototype.put as (...args: unknown[]) => IDBRequest;
      IDBObjectStore.prototype.put = function (this: IDBObjectStore, ...args: unknown[]) {
        const record = args[0] as { key?: string } | undefined;
        const failing = (window as unknown as { __failRevisionWrites?: boolean }).__failRevisionWrites;
        if (failing && typeof record?.key === "string" && record.key.startsWith("revisions:")) {
          throw new DOMException("The quota has been exceeded.", "QuotaExceededError");
        }
        return original.apply(this, args);
      } as typeof IDBObjectStore.prototype.put;
    });

    scriptDialogs(page);
    await openApp(page);
    await waitForWorkspace(page, (workspace) => workspace.notes.length > 0, "the seeded notes committed to the device");

    const title = uniqueTitle("Restore");
    const originalText = `# ${title}\n\nAN OLD VERSION\n`;
    const currentText = `# ${title}\n\nCURRENT TEXT\n`;
    await newNote(page, title, originalText);

    // Opening a note is what records the version of it: this open saves AN OLD VERSION as history.
    await reloadApp(page);
    const body = await openNote(page, title);
    await expectBodyWords(page, originalText);

    await body.fill(currentText);
    await waitForWorkspace(
      page,
      (workspace) => workspace.notes.some((note) => note.title === title && note.content === currentText),
      "the current text committed to the device",
    );

    await page.evaluate(() => {
      (window as unknown as { __failRevisionWrites?: boolean }).__failRevisionWrites = true;
    });

    await openEditorMenu(page);
    const historyButton = page.getByRole("button", { name: /^Version history \(\d+\)$/ });
    await expect(historyButton).toBeVisible();
    await expect(historyButton).not.toHaveText("Version history (0)");
    await historyButton.click();

    // A version is recorded every time the note is opened, so there is more than one Restore button here;
    // the newest is the one a person would click.
    const restore = page.getByRole("button", { name: "Restore", exact: true }).last();
    await expect(restore).toBeVisible();
    await restore.click();

    // The claim: nothing was restored, and the text that was on screen is still on screen.
    await expect(page.getByText("Nothing was restored", { exact: false })).toBeVisible();
    await expect(page.getByText("Version restored", { exact: true })).toHaveCount(0);
    // The words, not the markdown prefix: live preview hides a heading's "#" unless the caret is on that
    // line, and the caret is not there now. The device check below compares the whole text exactly.
    await expectBodyWords(page, "CURRENT TEXT");

    // And the text is still on the device, not just in the editor.
    await waitForWorkspace(
      page,
      (workspace) => workspace.notes.some((note) => note.title === title && note.content === currentText),
      "the note still holding the current text after the failed restore",
    );
    await reloadApp(page);
    await openNote(page, title);
    await expectBodyWords(page, currentText);
  });
});
