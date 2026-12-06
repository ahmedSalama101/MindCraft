import { expect, test } from "@playwright/test";
import { newNote, openApp, readWorkspace, scriptDialogs, uniqueTitle, waitForWorkspace } from "./helpers";

/**
 * The `/` menu is how the toolbar's actions are reachable on a phone without scrolling a row of buttons.
 *
 * The two things it must never do: open in the middle of a sentence, where a slash is a date or a path, and
 * leave the query it was opened with in the note. Both are asserted here, because both are invisible in a
 * unit test of the filter alone.
 */
test.describe("the slash menu", () => {
  test("typing a slash at the start of a line offers the toolbar, and inserts what was chosen", async ({ page }) => {
    scriptDialogs(page);
    await openApp(page);
    const title = uniqueTitle("Slash menu");
    await newNote(page, title, `# ${title}\n\n`);

    const body = page.getByPlaceholder(/Start writing/);
    await body.click();
    await page.keyboard.press("Control+End");
    await body.type("/head");

    // Filtered to the headings, with what each one inserts beside it. All six levels are offered now, so
    // the first row is Heading 1 and the two the menu used to carry are still in the list.
    const menu = page.getByRole("listbox", { name: "Insert" });
    await expect(menu).toBeVisible();
    await expect(menu.getByRole("option")).toHaveCount(6);
    await expect(menu.getByRole("option").first()).toContainText("Heading 1");
    await expect(menu.getByRole("option").first()).toContainText("# ");

    await page.keyboard.press("Enter");
    await expect(menu).toHaveCount(0);
    // The query is gone, the prefix is in its place, and the caret is after it.
    await expect(body).toHaveValue(/# $/);
    await waitForWorkspace(
      page,
      (workspace) => workspace.notes.some((note) => note.title === title && note.content.endsWith("# ")),
      "the heading prefix in the note",
    );
    expect((await readWorkspace(page)).notes.find((n) => n.title === title)?.content, "no /head left behind").not.toContain("/head");
  });

  test("choosing a callout writes the marker and leaves the caret in the title", async ({ page }) => {
    scriptDialogs(page);
    await openApp(page);
    const title = uniqueTitle("Slash callout");
    await newNote(page, title, `# ${title}\n\n`);

    const body = page.getByPlaceholder(/Start writing/);
    await body.click();
    await page.keyboard.press("Control+End");
    await body.type("/callout");
    await expect(page.getByRole("listbox", { name: "Insert" }).getByRole("option")).toHaveCount(1);
    await page.keyboard.press("Enter");
    // The marker and its body line, with the caret after the marker so the title can be typed.
    await body.type("Read this");
    await expect(body).toHaveValue(/> \[!note\] Read this\n> $/);
    await waitForWorkspace(
      page,
      (workspace) => workspace.notes.some((note) => note.title === title && note.content.includes("> [!note] Read this")),
      "the callout in the note",
    );
  });

  test("a slash inside a sentence is left alone", async ({ page }) => {
    scriptDialogs(page);
    await openApp(page);
    const title = uniqueTitle("Slash in a sentence");
    await newNote(page, title, `# ${title}\n\ndate: `);

    const body = page.getByPlaceholder(/Start writing/);
    await body.click();
    await page.keyboard.press("Control+End");
    await body.type("12/12");
    await expect(page.getByRole("listbox", { name: "Insert" })).toHaveCount(0);
    await expect(body).toHaveValue(/date: 12\/12$/);
  });

  test("choosing Bold selects the placeholder, so typing replaces it", async ({ page }) => {
    scriptDialogs(page);
    await openApp(page);
    const title = uniqueTitle("Slash bold");
    await newNote(page, title, `# ${title}\n\n`);

    const body = page.getByPlaceholder(/Start writing/);
    await body.click();
    await page.keyboard.press("Control+End");
    await body.type("/bold");
    await page.keyboard.press("Enter");
    await expect(body).toHaveValue(/\*\*bold\*\*$/);
    // The placeholder is selected: one character replaces all four letters.
    await body.type("hi");
    await expect(body).toHaveValue(/\*\*hi\*\*$/);
  });

  test("Escape closes the menu for that command only, and a new slash opens it again", async ({ page }) => {
    scriptDialogs(page);
    await openApp(page);
    const title = uniqueTitle("Slash escape again");
    await newNote(page, title, `# ${title}\n\n`);

    const body = page.getByPlaceholder(/Start writing/);
    await body.click();
    await page.keyboard.press("Control+End");
    await body.type("/");
    await expect(page.getByRole("listbox", { name: "Insert" })).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(page.getByRole("listbox", { name: "Insert" })).toHaveCount(0);

    // One more character is a different command being typed, so the menu is back.
    await body.type("h");
    await expect(page.getByRole("listbox", { name: "Insert" })).toBeVisible();
    await page.keyboard.press("Escape");
    // And a new line starts a new command.
    await page.keyboard.press("Enter");
    await body.type("/");
    await expect(page.getByRole("listbox", { name: "Insert" })).toBeVisible();
  });

  test("Escape closes the menu and leaves the text as typed", async ({ page }) => {
    scriptDialogs(page);
    await openApp(page);
    const title = uniqueTitle("Slash escape");
    await newNote(page, title, `# ${title}\n\n`);

    const body = page.getByPlaceholder(/Start writing/);
    await body.click();
    await page.keyboard.press("Control+End");
    await body.type("/");
    await expect(page.getByRole("listbox", { name: "Insert" })).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(page.getByRole("listbox", { name: "Insert" })).toHaveCount(0);
    await expect(body).toHaveValue(/\/$/);
  });
});
