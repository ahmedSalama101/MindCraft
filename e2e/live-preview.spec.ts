import { expect, test } from "@playwright/test";
import { newNote, openApp, readWorkspace, reloadApp, setMode, waitForWorkspace } from "./helpers";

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
  await page.getByRole("button", { name: "Mode", exact: true }).click();
  await expect(page.getByLabel("Editing mode")).toHaveValue("edit");
  await setMode(page, "live");
  await reloadApp(page);
  await page.getByRole("button", { name: "Mode", exact: true }).click();
  await expect(page.getByLabel("Editing mode")).toHaveValue("live");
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
