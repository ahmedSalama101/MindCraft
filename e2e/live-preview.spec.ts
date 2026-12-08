import { expect, test, type Page } from "@playwright/test";
import { newNote, noteRow, openApp, openEditorMenu, readWorkspace, reloadApp, setMode, waitForWorkspace } from "./helpers";

/** The surface the note is showing, read the way a person can see it: the bar's primary button is named for
 *  the surface it switches to, and the more menu names the third one. */
async function surface(page: Page): Promise<"live" | "edit" | "read"> {
  const primary = page.getByRole("button", { name: /^(Read|Edit)$/ }).first();
  if (((await primary.textContent()) ?? "").trim() === "Edit") return "read";
  await openEditorMenu(page);
  const toSource = await page.getByRole("button", { name: "Source", exact: true }).count();
  await page.getByRole("button", { name: "More actions", exact: true }).click();
  return toSource ? "live" : "edit";
}

/** Live is the mode the app ships in, so it is the mode the suite has to drive. These are the defects that
 *  got through while every other spec seeded and read its note in Source: a mode that did not survive a
 *  reload, a keystroke that could not cross a block boundary, and a long list drawn as one textarea. */
test("the mode survives a reload", async ({ page }) => {
  await openApp(page);
  await newNote(page, "Mode", "one\n\ntwo\n");
  await setMode(page, "live");
  await setMode(page, "edit");
  await reloadApp(page);
  // A reload opens the list, not the last note, so the note is opened again before the mode is read.
  await noteRow(page, "Mode").click();
  await expect.poll(() => surface(page)).toBe("edit");
  await setMode(page, "live");
  await reloadApp(page);
  await noteRow(page, "Mode").click();
  await expect.poll(() => surface(page)).toBe("live");
});

test("a keystroke in one block leaves the note's other bytes alone", async ({ page }) => {
  await openApp(page);
  await newNote(page, "Blocks", "First para\n\nSecond para\n");
  await setMode(page, "live");
  const second = page.locator("[data-unit]").filter({ hasText: "Second para" }).first();
  await second.click();
  await page.keyboard.press("End");
  await page.keyboard.type("X");
  await waitForWorkspace(page, (w) => w.notes.some((n) => n.title === "Blocks" && n.content === "First para\n\nSecond paraX\n"), "the note with one character added to its second block");
});

test("backspace at the start of a block joins it to the block above", async ({ page }) => {
  await openApp(page);
  await newNote(page, "Join", "First para\n\nSecond para\n");
  await setMode(page, "live");
  const second = page.locator("[data-unit]").filter({ hasText: "Second para" }).first();
  await second.click();
  await page.keyboard.press("Home");
  await page.keyboard.press("Backspace");
  await waitForWorkspace(page, (w) => w.notes.some((n) => n.title === "Join" && n.content === "First para\nSecond para\n"), "the two paragraphs joined into one");
  const stored = await readWorkspace(page);
  expect(stored.notes.find((n) => n.title === "Join")?.content).toBe("First para\nSecond para\n");
});

test("a note of four hundred bullets is drawn as items, and one item is the source", async ({ page }) => {
  await openApp(page);
  const bullets = Array.from({ length: 400 }, (_, i) => `- item ${i}`).join("\n") + "\n";
  await newNote(page, "Bullets", bullets);
  await setMode(page, "live");
  const items = page.locator("li[data-unit]");
  await expect(items).toHaveCount(400);
  await expect(page.getByLabel("Current block")).toHaveCount(1);
  await items.nth(9).click();
  await expect(page.getByLabel("Current block")).toHaveValue(/- item 9/);
  await page.keyboard.press("End");
  await page.keyboard.type("Y");
  await waitForWorkspace(page, (w) => (w.notes.find((n) => n.title === "Bullets")?.content ?? "").includes("- item 9Y"), "the ninth item with a character added");
});

test("Ctrl+End goes to the end of the note, not the end of the block", async ({ page }) => {
  await openApp(page);
  await newNote(page, "Edges", "First para\n\nSecond para\n\nThird para\n");
  await setMode(page, "live");
  // The caret starts in the first block. Ctrl+End must move it to the last block, so a character typed after
  // it lands at the end of the note and not at the end of whatever block was in source.
  await page.getByLabel("Current block").first().click();
  await page.keyboard.press("Control+End");
  await page.keyboard.type("Z");
  await waitForWorkspace(
    page,
    (w) => w.notes.some((n) => n.title === "Edges" && n.content === "First para\n\nSecond para\n\nThird paraZ\n"),
    "the character typed at the end of the note, in the last block",
  );
  // And Ctrl+Home comes back to the first.
  await page.keyboard.press("Control+Home");
  await page.keyboard.type("Y");
  await waitForWorkspace(
    page,
    (w) => w.notes.some((n) => n.title === "Edges" && n.content.startsWith("YFirst para")),
    "the character typed at the start of the note, in the first block",
  );
});

/** C1: the block in source was as many rows tall as it had line endings, so a paragraph that wrapped to
 *  nine lines was still a one-row box: the text scrolled inside it and the lines above the caret were
 *  clipped, while the same paragraph rendered below showed all of it. The height is measured from the
 *  content now, so the box follows the wrap and nothing is left to scroll inside it. */
test("a wrapped paragraph fills its block instead of scrolling inside a one-row box", async ({ page }) => {
  await openApp(page);
  const paragraph =
    "This paragraph is long enough that it wraps across several lines of the editor column, which is exactly the case where a one row tall box started scrolling inside itself and hid the text above the caret.";
  await newNote(page, "Tall", paragraph + "\n");
  await setMode(page, "live");
  const box = page.locator('textarea[aria-label="Current block"]').first();
  await box.click();
  // The block may own the line ending after it, so the value starts with the paragraph and no more.
  expect((await box.inputValue()).startsWith(paragraph)).toBe(true);
  const m = await box.evaluate((el: HTMLTextAreaElement) => ({
    client: el.clientHeight,
    scroll: el.scrollHeight,
    line: parseFloat(getComputedStyle(el).lineHeight) || 0,
  }));
  // The text needs more than one line, so the box has to be more than one line tall...
  expect(m.scroll).toBeGreaterThan(m.line * 2);
  // ...and tall enough for all of it. The one line it may be short is the block's own terminator, which it
  // owns but does not draw; anything more than that would be text scrolling inside the box again.
  expect(m.client).toBeGreaterThan(m.line);
  expect(m.client).toBeGreaterThanOrEqual(m.scroll - m.line - 1);
});

/** C2: Enter at the end of the last paragraph left the caret in the unit that holds only the line ending,
 *  which drew as an empty box several lines tall; the first keystroke then re-split the note, threw that box
 *  away and put the character in the paragraph above. The last block owns that line ending now, so the caret
 *  stays in the box it was typed in and the character lands where the person is looking. */
test("Enter at the end of the last paragraph keeps the caret in that block", async ({ page }) => {
  await openApp(page);
  await newNote(page, "Tail", "Only paragraph\n");
  await setMode(page, "live");
  const box = page.locator('textarea[aria-label="Current block"]').first();
  await box.click();
  await page.keyboard.press("End");
  await page.keyboard.press("Enter");
  // One box, not two: the blank block the caret used to land in is gone.
  await expect(page.locator('textarea[aria-label="Current block"]')).toHaveCount(1);
  // And it is one empty line taller, not five: the box is the paragraph plus the line it owns.
  const afterEnter = await box.evaluate((el: HTMLTextAreaElement) => ({
    client: el.clientHeight,
    scroll: el.scrollHeight,
    line: parseFloat(getComputedStyle(el).lineHeight) || 0,
  }));
  expect(afterEnter.client).toBeLessThanOrEqual(afterEnter.line * 3);
  expect(afterEnter.client).toBeGreaterThanOrEqual(afterEnter.scroll - 1);
  // The keystroke lands in this block, in the box the caret is in.
  await page.keyboard.type("X");
  const typed = await box.inputValue();
  expect(typed.replace(/\n$/, "")).toBe("Only paragraph\nX");
  // The store debounces, so the saved text is polled rather than read once.
  await expect.poll(async () => {
    const saved = await readWorkspace(page);
    return saved.notes.find((n) => n.title === "Tail")?.content.replace(/\n+$/, "");
  }).toBe("Only paragraph\nX");
});
