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

  /** A real touch, through the browser's own input pipeline, so the page sees what a finger produces:
   *  pointer events of type touch, a context menu on a long hold, a click only on a quick lift. Playwright's
   *  `tap` is a down and up with no time between them, so it cannot express a long press. */
  async function touch(page: import("@playwright/test").Page, row: import("@playwright/test").Locator, hold: number, drag = 0) {
    const box = await row.boundingBox();
    if (!box) throw new Error("the row has no box to touch");
    const x = box.x + 40;
    const y = box.y + box.height / 2;
    const cdp = await page.context().newCDPSession(page);
    await cdp.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [{ x, y }] });
    if (drag) {
      await page.waitForTimeout(50);
      await cdp.send("Input.dispatchTouchEvent", { type: "touchMove", touchPoints: [{ x, y: y + drag }] });
    }
    await page.waitForTimeout(hold);
    await cdp.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
    await cdp.detach();
  }

  async function listWith(page: import("@playwright/test").Page, title: string) {
    scriptDialogs(page);
    await openApp(page);
    await newNote(page, title, `# ${title}\n\nbody\n`, { expectRow: false });
    await waitForWorkspace(page, (w) => w.notes.some((n) => n.title === title), "the note on the device");
    // Reload lands on the list: at phone width the sidebar is hidden while a note is open.
    await reloadApp(page);
    await expect(noteRow(page, title)).toBeVisible();
    return noteRow(page, title);
  }

  test("a long press on a note row opens its menu and does not open the note", async ({ page }) => {
    const title = uniqueTitle("Long press");
    const row = await listWith(page, title);
    await touch(page, row, 700);
    const menu = page.getByRole("menu", { name: "Note actions" });
    await expect(menu, "holding a row for 700ms opens its menu").toBeVisible();
    await expect(menu).toContainText(title);
    for (const label of ["Open", "Rename…", "Move to folder…", "Duplicate", "Copy link", "Export as .md", "Version history", "Move to Trash"]) {
      await expect(menu.getByRole("menuitem", { name: label })).toBeVisible();
    }
    await expect(page.getByPlaceholder(/Start writing/), "the note must not open behind the menu").toHaveCount(0);
  });

  test("a quick tap opens the note and no menu, and a tap after a long press is not swallowed", async ({ page }) => {
    const title = uniqueTitle("Tap after hold");
    const row = await listWith(page, title);

    await touch(page, row, 40);
    await expect(page.getByRole("menu")).toHaveCount(0);
    await expect(page.getByPlaceholder(/Start writing/), "a quick tap opens the note").toBeVisible();

    await reloadApp(page);
    await touch(page, noteRow(page, title), 700);
    await expect(page.getByRole("menu", { name: "Note actions" })).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(page.getByRole("menu")).toHaveCount(0);

    // The menu opened under the finger, so the lift never reached the row. The next tap on it still has to open the note.
    await touch(page, noteRow(page, title), 40);
    await expect(page.getByPlaceholder(/Start writing/), "the first tap after a long press must open the note").toBeVisible();
  });

  test("a finger that moves is scrolling, not pressing: no menu", async ({ page }) => {
    const title = uniqueTitle("Scroll not press");
    const row = await listWith(page, title);
    await touch(page, row, 700, 40);
    await expect(page.getByRole("menu")).toHaveCount(0);
  });

  test("an action chosen from the menu on a phone does what it says", async ({ page }) => {
    const title = uniqueTitle("Menu action");
    const row = await listWith(page, title);
    await touch(page, row, 700);
    await page.getByRole("menuitem", { name: "Duplicate" }).tap();
    await waitForWorkspace(page, (w) => w.notes.filter((n) => n.title.startsWith(title)).length === 2, "the note and its duplicate on the device");
    await expect(page.getByRole("menu")).toHaveCount(0);
  });
});
