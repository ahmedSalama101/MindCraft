import { expect, test } from "@playwright/test";
import { bodyField, newNote, openApp, openEditorMenu, readWorkspace, uniqueTitle, waitForWorkspace, waitForReady } from "./helpers";

/**
 * The CodeMirror surface is reached with `?editor=codemirror`, and the choice is remembered on the device, so a
 * second visit needs no link. These tests prove the four things a person would notice first: the note opens and
 * reads, typing reaches the stored note, one undo inside the body takes a typed word back, and Read mode still
 * draws the markdown. The block editor is what a visitor without the flag gets and is covered by the rest of the
 * suite.
 */
test.describe("the CodeMirror surface", () => {
  test("opens a note, edits it, saves it, undoes one step and survives a reload", async ({ page }) => {
    await openApp(page);
    await page.goto("/?editor=codemirror");
    await waitForReady(page);
    const title = uniqueTitle("CodeMirror note");
    const seed = `# ${title}\n\nSome **bold**, some *italic*, \`code\` and a [[link]].\n`;
    await newNote(page, title, seed);

    // The note is stored byte for byte: the surface writes nothing on its own.
    const opened = await readWorkspace(page);
    expect(opened.notes.find((n) => n.title === title)?.content).toBe(seed);

    // The body is the CodeMirror surface, not a textarea, and it holds the whole note.
    const body = bodyField(page);
    await expect(body).toHaveAttribute("contenteditable", "true");
    await expect(body).toContainText("Some bold");

    // Typing at the end reaches the stored note through the app's own save path.
    await body.click();
    await page.keyboard.press("Control+End");
    await page.keyboard.type(" Typed on the new surface.");
    await waitForWorkspace(
      page,
      (workspace) => workspace.notes.some((n) => n.title === title && n.content.includes("Typed on the new surface.")),
      "the typed words to be saved",
    );

    // One undo inside the body takes the typed text back: the surface owns the note's history.
    await page.keyboard.press("Control+z");
    await waitForWorkspace(
      page,
      (workspace) => workspace.notes.some((n) => n.title === title && n.content === seed),
      "one undo to put the note back",
    );

    // A reload keeps the note and the surface, because the device remembered the choice.
    await page.reload();
    await waitForReady(page);
    await page.getByText(title, { exact: true }).first().click();
    await expect(bodyField(page)).toContainText("Some bold");

    // Read mode is the renderer, unchanged: the bold arrives as a <strong>, and the title heading is the
    // header's, because a reading note draws its body without the heading that repeats its own name.
    await page.getByRole("button", { name: "Read", exact: true }).first().click();
    const read = page.locator(".read-blocks");
    await expect(read).toContainText("Some bold");
    await expect(read.locator("strong").first()).toBeVisible();
  });
});
