import { expect, test } from "@playwright/test";
import {
  newNote,
  noteRow,
  openApp,
  openEditorMenu,
  openNote,
  readWorkspace,
  reloadApp,
  scriptDialogs,
  uniqueTitle,
  waitForDialogs,
  waitForWorkspace,
  type DialogLog,
  waitForReady,
  createNote,
} from "./helpers";

/** The everyday notebook flows: a note is created, edited, deleted, and each time the device is
 *  asked directly whether the change is really there, then the page is reloaded to prove it survived. */
test.describe("notes", () => {
  let dialogs: DialogLog;

  test.beforeEach(async ({ page }) => {
    dialogs = scriptDialogs(page);
    await openApp(page);
  });

  test("the built app starts with no uncaught error", async ({ page }) => {
    const errors: string[] = [];
    page.on("pageerror", (error) => errors.push(error.message));
    await page.goto("/");
    await waitForReady(page);
    expect(errors).toEqual([]);
  });

  test("typing a new note title names it in the list and header", async ({ page }) => {
    const title = uniqueTitle("Typed title");
    await createNote(page);
    const editor = page.getByPlaceholder(/Start writing/);
    await editor.fill("");
    await editor.pressSequentially(`# ${title}\n\nMy new note\n`);
    await waitForWorkspace(page, (w) => w.notes.some((n) => n.content.includes(title)), "the typed heading on the device");
    await expect(noteRow(page, title), "typing the full heading must name the note in the list").toBeVisible();
    await expect(page.getByLabel("Note title"), "matching first heading replaces the title field").toHaveCount(0);
    expect((await readWorkspace(page)).notes.find((n) => n.content.includes(title))?.title).toBe(title);
  });

  test("an explicit list rename stays named after reopening the editor", async ({ page }) => {
    const title = uniqueTitle("Explicit rename");
    await newNote(page, title, "A body without a title heading.\n");
    await reloadApp(page);
    const body = await openNote(page, title);
    await expect(page.getByLabel("Note title")).toHaveValue(title);
    await body.press("End");
    await body.pressSequentially("More words.");
    await waitForWorkspace(page, (w) => w.notes.some((n) => n.title === title && n.content.includes("More words.")), "the explicit name remains while typing");
    await reloadApp(page);
    await expect(noteRow(page, title)).toBeVisible();
  });

  test("a created note reaches the device and survives a reload", async ({ page }) => {
    const title = uniqueTitle("Created note");
    const content = `# ${title}\n\nwritten by the browser suite\n`;
    await newNote(page, title, content);

    await expect(noteRow(page, title)).toBeVisible();
    const stored = await readWorkspace(page);
    const note = stored.notes.find((n) => n.title === title);
    expect(note, "the created note must be in the workspace the app wrote").toBeTruthy();
    expect(note?.content).toBe(content);

    await reloadApp(page);
    await expect(noteRow(page, title)).toBeVisible();
    const body = await openNote(page, title);
    await expect(body).toHaveValue(content);
  });

  test("an edited title and body are saved and survive a reload", async ({ page }) => {
    const title = uniqueTitle("Edited note");
    const renamed = `${title} renamed`;
    const first = `# ${title}\n\nfirst version\n`;
    const second = `# ${renamed}\n\nsecond version, edited in the browser\n`;
    await newNote(page, title, first);

    const body = await openNote(page, title);
    await body.fill(second);
    // Read mode always exposes the title header; edit mode delegates a matching H1 to the body.
    await page.getByRole("button", { name: "Read", exact: true }).click();
    const titleField = page.getByLabel("Note title");
    await titleField.fill(renamed);
    await titleField.press("Enter");

    await waitForWorkspace(
      page,
      (workspace) => workspace.notes.some((n) => n.title === renamed && n.content === second),
      `the renamed note "${renamed}" with its edited body`,
    );

    await reloadApp(page);
    await expect(noteRow(page, renamed)).toBeVisible();
    await expect(noteRow(page, title)).toHaveCount(0);
    const reopened = await openNote(page, renamed);
    await expect(reopened).toHaveValue(second);
  });

  test("delete removes the note from the tree and from the device", async ({ page }) => {
    const title = uniqueTitle("Deleted note");
    await newNote(page, title, `# ${title}\n\nthis note is deleted\n`);

    await openEditorMenu(page);
    const permanent = page.getByRole("button", { name: "Delete note" });
    if ((await permanent.count()) === 0) {
      // Skip only for the build shape we know: a trash-backed "Move to Trash". Anything else means
      // the affordance moved or was renamed, and a silent skip would hide exactly that.
      expect(
        await page.getByRole("button", { name: "Move to Trash" }).count(),
        "the editor menu must offer either \"Delete note\" (a build without a trash) or \"Move to Trash\" (a build with one); with neither, this suite needs updating",
      ).toBe(1);
      test.skip(true, "this build has no permanent delete: deleting moves the note to the Trash, which trash.spec.ts covers");
    }
    await permanent.click();
    await waitForDialogs(dialogs, 1);
    expect(dialogs.messages[0]).toContain(title);

    await expect(noteRow(page, title)).toHaveCount(0);
    await waitForWorkspace(page, (workspace) => !workspace.notes.some((n) => n.title === title), `no note titled "${title}"`);

    await reloadApp(page);
    await expect(noteRow(page, title)).toHaveCount(0);
  });
});
