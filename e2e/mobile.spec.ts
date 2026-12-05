import { expect, test } from "@playwright/test";
import {
  newNote,
  noteRow,
  openApp,
  openEditorMenu,
  openNote,
  readStoredFiles,
  reloadApp,
  scriptDialogs,
  uniqueTitle,
  waitForWorkspace,
} from "./helpers";

/**
 * The phone layout is a different set of controls, not a smaller desktop: below the md breakpoint the
 * header paperclip is hidden and the only way to attach a file is the editor's ⋯ menu. That is the
 * path a person on a phone takes, and it is the one that had never been clicked.
 *
 * This file runs only in the "phone" project (Pixel 5 viewport, touch), see playwright.config.ts.
 */
test.describe("phone layout", () => {
  test("attaching a file from the editor menu works and survives a reload", async ({ page }) => {
    scriptDialogs(page);
    await openApp(page);
    const title = uniqueTitle("Phone attachment");
    // The sidebar, and with it the note list, is hidden while a note is open at this width.
    await newNote(page, title, `# ${title}\n\nattached from the phone menu\n`, { expectRow: false });

    // Proof this test is exercising the phone path: no paperclip in the header at this width.
    await expect(page.getByRole("button", { name: "Attach file", exact: true })).toHaveCount(0);

    const text = "phone attachment bytes\n";
    const bytes = Buffer.from(text, "utf8");
    const base64 = bytes.toString("base64");

    await openEditorMenu(page);
    const chooserPromise = page.waitForEvent("filechooser");
    await page.getByRole("button", { name: "Attach file", exact: true }).click();
    const chooser = await chooserPromise;
    await chooser.setFiles({ name: "phone-note.txt", mimeType: "text/plain", buffer: bytes });

    const body = page.getByPlaceholder(/Start writing/);
    await expect(body).toHaveValue(/attach:[a-z0-9]+/i);
    const id = /attach:([a-z0-9]+)/i.exec(await body.inputValue())?.[1] ?? "";
    expect(id, "the note must reference the file the menu attached").not.toBe("");

    const stored = await readStoredFiles(page);
    expect(stored).toHaveLength(1);
    expect(stored[0]).toMatchObject({ id, name: "phone-note.txt", type: "text/plain", size: bytes.length });
    expect(stored[0].bytes, "the bytes on the device must be the bytes that were picked").toBe(base64);
    await waitForWorkspace(
      page,
      (workspace) => workspace.notes.some((n) => n.title === title && n.content.includes(`attach:${id}`)),
      "the note referencing the attached file",
    );

    // Back to the list (the only way to see it at this width), then reload.
    await page.getByRole("button", { name: "Back", exact: true }).click();
    await expect(noteRow(page, title)).toBeVisible();
    await reloadApp(page);
    await expect(noteRow(page, title)).toBeVisible();

    const reopened = await openNote(page, title);
    await expect(reopened).toHaveValue(new RegExp(`attach:${id}`));
    await page.getByRole("button", { name: "Read", exact: true }).click();
    await expect(page.getByRole("link", { name: "phone-note.txt" })).toBeVisible();
    expect((await readStoredFiles(page))[0]?.bytes, "the attachment must survive a reload").toBe(base64);
  });
});
