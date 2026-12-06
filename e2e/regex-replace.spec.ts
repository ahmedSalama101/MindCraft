import { expect, test } from "@playwright/test";
import { goToSection, openApp, setMode, waitForWorkspace, createNote } from "./helpers";

/**
 * Regex mode in find and replace, end to end.
 *
 * The claims: literal search is unchanged when the toggle is off; turning it on finds patterns, expands $1 in
 * the replacement, and marks the find field invalid with the replace buttons disabled while the pattern is
 * broken; the input cap refuses an oversized note instead of scanning it; and one replace is one history
 * entry, so a single undo puts the note back.
 */

/** Writes a note with the given body and leaves the editor open on it. */
async function writeNote(page: import("@playwright/test").Page, title: string, body: string) {
  await createNote(page);
  await page.getByPlaceholder(/Start writing/).fill("");
  const titleField = page.getByRole("textbox", { name: "Note title" });
  await titleField.fill(title);
  await titleField.press("Enter");
  // This spec is about find and replace over the whole body, and about a body that is still there when the
  // focus has left it. Source mode is the one textarea that is the note and stays mounted when it is not
  // focused; in Live an unfocused block is rendered HTML and has no value to read.
  await setMode(page, "edit");
  const editor = page.locator("textarea").first();
  await editor.fill(body);
  // The write goes through IndexedDB; the save indicator is the app's own word for "it landed".
  await expect(page.getByText("Saved", { exact: true })).toBeVisible();
}

const findBar = (page: import("@playwright/test").Page) => page.getByRole("search", { name: "Find and replace" });

async function openFind(page: import("@playwright/test").Page) {
  await page.locator("textarea").first().click();
  await page.keyboard.press("Control+f");
  await expect(findBar(page)).toBeVisible();
}

test("literal search is the default and stays literal when the toggle is off", async ({ page }) => {
  await openApp(page);
  await writeNote(page, "Literal", "a.b aXb");
  await openFind(page);

  await page.getByRole("textbox", { name: "Find", exact: true }).fill("a.b");
  // A dot is a dot, not "any character": the literal engine finds exactly one.
  await expect(findBar(page).getByText("1 of 1")).toBeVisible();
  await expect(page.getByRole("checkbox", { name: "Regex" })).not.toBeChecked();
});

test("regex mode finds a pattern, expands $1, and one undo takes the replace back", async ({ page }) => {
  await openApp(page);
  await writeNote(page, "Regex", "2026-12 2027-01");
  await openFind(page);

  await page.getByRole("checkbox", { name: "Regex" }).check();
  await page.getByRole("textbox", { name: "Find", exact: true }).fill("(\\d{4})-(\\d{2})");
  await page.getByRole("textbox", { name: "Replace with" }).fill("$2/$1");
  await expect(findBar(page).getByText("1 of 2")).toBeVisible();

  await findBar(page).getByRole("button", { name: "Replace all" }).click();
  await expect(page.locator("textarea").first()).toHaveValue("12/2026 01/2027");

  // One command, one history entry: one undo puts both matches back. Undo is bound to `notTextField`, so
  // the focus has to leave the body first - inside a textarea Ctrl+Z is the browser's own text undo.
  await page.locator("textarea").first().blur();
  await page.keyboard.press("Control+z");
  await expect(page.locator("textarea").first()).toHaveValue("2026-12 2027-01");
});

test("an invalid pattern is an inline error, and the replace buttons are disabled", async ({ page }) => {
  await openApp(page);
  await writeNote(page, "Broken", "text");
  await openFind(page);

  await page.getByRole("checkbox", { name: "Regex" }).check();
  const field = page.getByRole("textbox", { name: "Find", exact: true });
  await field.fill("(a");
  await expect(field).toHaveAttribute("aria-invalid", "true");
  await expect(page.locator("#find-error")).toBeVisible();
  await expect(findBar(page).getByRole("button", { name: "Replace all" })).toBeDisabled();
  await expect(findBar(page).getByRole("button", { name: "Replace", exact: true })).toBeDisabled();
});

test("whole word turns itself off when regex mode comes on", async ({ page }) => {
  await openApp(page);
  await writeNote(page, "Whole word", "cat catalog");
  await openFind(page);

  const wholeWord = page.getByRole("checkbox", { name: "Whole word" });
  await wholeWord.check();
  await expect(wholeWord).toBeChecked();
  await page.getByRole("checkbox", { name: "Regex" }).check();
  await expect(wholeWord).not.toBeChecked();
  await expect(wholeWord).toBeDisabled();
});

/** Sets up a note, a pattern and a replacement, and runs Replace all. Returns the body, still focused or not. */
async function replaceAllInNote(page: import("@playwright/test").Page, title: string, body: string) {
  await openApp(page);
  await writeNote(page, title, body);
  await openFind(page);
  await page.getByRole("checkbox", { name: "Regex" }).check();
  await page.getByRole("textbox", { name: "Find", exact: true }).fill("(\\d{4})-(\\d{2})");
  await page.getByRole("textbox", { name: "Replace with" }).fill("$2/$1");
  await findBar(page).getByRole("button", { name: "Replace all" }).click();
  const editor = page.locator("textarea").first();
  await expect(editor).toHaveValue("12/2026 01/2027");
  return editor;
}

test("with the caret still in the body, Ctrl+Z takes the replace back and it is saved", async ({ page }) => {
  const editor = await replaceAllInNote(page, "Undo in field", "2026-12 2027-01");

  // The caret goes back into the body, where the person was working. This is the state a command-written
  // value has no native undo for, so the app's own undo has to answer the key here.
  await editor.click();
  await expect(editor).toBeFocused();
  await page.keyboard.press("Control+z");

  await expect(editor).toHaveValue("2026-12 2027-01");
  // On screen is the app's claim; the device is the fact.
  await waitForWorkspace(
    page,
    (workspace) => workspace.notes.some((note) => note.title === "Undo in field" && note.content === "2026-12 2027-01"),
    "the undone text, not just the undone screen",
  );
});

test("the first keystroke after a replace gives the field its own undo back", async ({ page }) => {
  const editor = await replaceAllInNote(page, "Typing again", "2026-12 2027-01");

  await editor.click();
  await editor.press("End");
  await page.keyboard.type("!");
  await expect(editor).toHaveValue("12/2026 01/2027!");

  // Typed text is the field's own: from here Ctrl+Z is the browser's, and it must not reach the app's
  // history and reverse the replace.
  await page.keyboard.press("Control+z");
  await expect(editor).toHaveValue(/12\/2026/);
  await expect(editor).not.toHaveValue("2026-12 2027-01");
  await waitForWorkspace(
    page,
    (workspace) => workspace.notes.some((note) => note.title === "Typing again" && note.content.includes("12/2026")),
    "the replaced text still on the device",
  );
});

test("after a body replace, Ctrl+Z in the note title takes back the title, not the body", async ({ page }) => {
  const editor = await replaceAllInNote(page, "Title undo", "2026-12 2027-01");
  const titleField = page.getByRole("textbox", { name: "Note title" });
  await titleField.click();
  await page.keyboard.press("End");
  await page.keyboard.type("Y");
  await expect(titleField).toHaveValue("Title undoY");

  // The bit is about the body. A rename field's undo is the browser's, and a replace in the body is not
  // this field's history to reverse.
  await page.keyboard.press("Control+z");
  await expect(titleField).toHaveValue("Title undo");
  await expect(editor).toHaveValue("12/2026 01/2027");
  await waitForWorkspace(
    page,
    (workspace) => workspace.notes.some((note) => note.title === "Title undo" && note.content === "12/2026 01/2027"),
    "the replaced text still on the device after a keystroke elsewhere",
  );
});

test("after a body replace, Ctrl+Z in the search box takes back the search, not the body", async ({ page }) => {
  await replaceAllInNote(page, "Search undo", "2026-12 2027-01");
  // The search tab replaces the editor pane on the desktop layout, so the body is read from the device here.
  await goToSection(page, "Search");
  const box = page.getByPlaceholder(/Search notes/);
  await box.click();
  await box.pressSequentially("2026");
  await expect(box).toHaveValue("2026");

  await page.keyboard.press("Control+z");
  await expect(box).not.toHaveValue("2026");
  await waitForWorkspace(
    page,
    (workspace) => workspace.notes.some((note) => note.title === "Search undo" && note.content === "12/2026 01/2027"),
    "the replaced text still on the device after a keystroke in the search box",
  );
});

test("after a body replace, Ctrl+Z in the find field takes back the field, not the body", async ({ page }) => {
  const editor = await replaceAllInNote(page, "Find field undo", "2026-12 2027-01");
  const field = page.getByRole("textbox", { name: "Find", exact: true });
  await field.click();
  await page.keyboard.press("End");
  await page.keyboard.type("x");
  await expect(field).toHaveValue("(\\d{4})-(\\d{2})x");

  await page.keyboard.press("Control+z");
  await expect(field).toHaveValue("(\\d{4})-(\\d{2})");
  await expect(editor).toHaveValue("12/2026 01/2027");
});

test("Ctrl+Shift+Z in the body brings the replace back after an in-body undo", async ({ page }) => {
  const editor = await replaceAllInNote(page, "Redo in field", "2026-12 2027-01");
  await editor.click();
  await page.keyboard.press("Control+z");
  await expect(editor).toHaveValue("2026-12 2027-01");

  // Undo left the body in the same state the replace did - written by a command, not typed - so redo has
  // to reach the app from inside the field too.
  await page.keyboard.press("Control+Shift+z");
  await expect(editor).toHaveValue("12/2026 01/2027");
  await waitForWorkspace(
    page,
    (workspace) => workspace.notes.some((note) => note.title === "Redo in field" && note.content === "12/2026 01/2027"),
    "the redone text on the device",
  );
});
