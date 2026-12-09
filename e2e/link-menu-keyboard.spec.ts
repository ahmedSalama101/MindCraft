import { expect, test } from "@playwright/test";
import { newNote, openApp, readWorkspace, scriptDialogs, uniqueTitle, waitForWorkspace, bodyField, expectBodyText, expectBodyWords } from "./helpers";

/**
 * The `[[` menu was a row of pills you could only touch. On a phone that is the whole interface, but with a
 * keyboard the menu sat there while the arrows moved the caret inside the text: pressing Enter put a newline
 * in the note, and the only way to choose was the mouse.
 *
 * These cases assert the keyboard path and the state it reports. The menu is a listbox with one selected
 * row, and the selected row is where the cursor is.
 */
test.describe("the link menu with a keyboard", () => {
  test("the arrows move the selection, Enter takes it, and the caret lands after the link", async ({ page }) => {
    scriptDialogs(page);
    await openApp(page);
    // Two notes with a shared word, so the query offers both and there is something to move between.
    const first = uniqueTitle("Keyboard alpha");
    const second = uniqueTitle("Keyboard beta");
    await newNote(page, first, `# ${first}\n\n`);
    await newNote(page, second, `# ${second}\n\n`);
    const host = uniqueTitle("Keyboard host");
    await newNote(page, host, `# ${host}\n\n`);

    const body = bodyField(page);
    await body.click();
    await page.keyboard.press("Control+End");
    await body.type("[[Keyboard");

    const menu = page.getByRole("listbox", { name: "Link to a note" });
    await expect(menu).toBeVisible();
    const rows = menu.getByRole("option");
    // The two notes that match, plus the alias row this menu offers for the first of them.
    const count = await rows.count();
    expect(count, "two matching notes and the alias row").toBeGreaterThanOrEqual(3);

    // Exactly one row is selected, and it is the first one.
    await expect(rows.first()).toHaveAttribute("aria-selected", "true");
    await expect(rows.nth(1)).toHaveAttribute("aria-selected", "false");

    await page.keyboard.press("ArrowDown");
    await expect(rows.first()).toHaveAttribute("aria-selected", "false");
    await expect(rows.nth(1)).toHaveAttribute("aria-selected", "true");
    await page.keyboard.press("ArrowUp");
    await expect(rows.first()).toHaveAttribute("aria-selected", "true");

    // The cursor wraps at both ends, so it cannot get stuck at one.
    await page.keyboard.press("ArrowUp");
    await expect(rows.nth(count - 1)).toHaveAttribute("aria-selected", "true");
    await page.keyboard.press("ArrowDown");
    await expect(rows.first()).toHaveAttribute("aria-selected", "true");

    // Take a plain title row, the second one.
    await page.keyboard.press("ArrowDown");
    const chosen = (await rows.nth(1).innerText()).trim();
    await page.keyboard.press("Enter");
    await expect(menu).toHaveCount(0);
    // The link is in the note, the query is gone, and the caret is past the closing brackets.
    await body.type(" and more");
    await expectBodyText(page, new RegExp(`\\[\\[${chosen}\\]\\] and more$`));
    await waitForWorkspace(
      page,
      (workspace) => workspace.notes.some((note) => note.title === host && note.content.includes(`[[${chosen}]] and more`)),
      "the chosen link in the note",
    );
    // One link, not the query plus a link: the row replaced what was typed.
    const content = (await readWorkspace(page)).notes.find((n) => n.title === host)?.content ?? "";
    expect(content.match(/\[\[/g)?.length, "one link, and no leftover query").toBe(1);
  });

  test("Escape closes the menu and leaves the text alone, and typing opens it again", async ({ page }) => {
    scriptDialogs(page);
    await openApp(page);
    const target = uniqueTitle("Escape target");
    await newNote(page, target, `# ${target}\n\n`);
    const host = uniqueTitle("Escape host");
    await newNote(page, host, `# ${host}\n\n`);

    const body = bodyField(page);
    await body.click();
    await page.keyboard.press("Control+End");
    await body.type("[[Escape");

    const menu = page.getByRole("listbox", { name: "Link to a note" });
    await expect(menu).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(menu).toHaveCount(0);
    // Escape closes the menu, not the note: the text is exactly what was typed.
    await expectBodyText(page, /\[\[Escape$/);

    // Another character is a new query, so the menu is back with its cursor at the top.
    await body.type(" ");
    await expect(menu).toBeVisible();
    await expect(menu.getByRole("option").first()).toHaveAttribute("aria-selected", "true");
  });

  test("the caret stays in the text, and the row the cursor is on is announced from there", async ({ page }) => {
    scriptDialogs(page);
    await openApp(page);
    const target = uniqueTitle("Announce target");
    await newNote(page, target, `# ${target}\n\n`);
    const host = uniqueTitle("Announce host");
    await newNote(page, host, `# ${host}\n\n`);

    const body = bodyField(page);
    await body.click();
    await page.keyboard.press("Control+End");
    await body.type("[[Announce");

    const menu = page.getByRole("listbox", { name: "Link to a note" });
    const rows = menu.getByRole("option");
    await expect(rows.first()).toBeVisible();

    // Focus never leaves the text, so the row has to be named from the text itself: the surface has to carry
    // `aria-activedescendant` (and `aria-controls`) while the menu is open. OPEN GAP: the CodeMirror surface
    // sets neither, so this spec fails and it is a real regression, not a stale test - the old textarea
    // carried both, and without them a screen reader does not hear the menu at all.
    const firstId = await rows.first().getAttribute("id");
    expect(firstId, "every row has an id to point at").toBeTruthy();
    await expect(body).toBeFocused();
    await expect(body).toHaveAttribute("aria-activedescendant", firstId!);

    await page.keyboard.press("ArrowDown");
    const secondId = await rows.nth(1).getAttribute("id");
    await expect(body).toHaveAttribute("aria-activedescendant", secondId!);
    await expect(page.locator(`#${secondId}`)).toHaveAttribute("aria-selected", "true");
    await expect(page.locator(`#${firstId}`)).toHaveAttribute("aria-selected", "false");

    // The list being driven is named too, so the announcement has a list to belong to.
    const controls = await body.getAttribute("aria-controls");
    expect(controls, "the textarea says which list it drives").toBeTruthy();
    await expect(page.locator(`#${controls}`)).toHaveAttribute("aria-label", "Link to a note");

    // With the menu closed there is nothing to point at.
    await page.keyboard.press("Escape");
    await expect(menu).toHaveCount(0);
    expect(await body.getAttribute("aria-activedescendant")).toBeNull();
  });

  test("a mouse moving over a row moves the cursor there, and a tap does not", async ({ page }) => {
    scriptDialogs(page);
    await openApp(page);
    const first = uniqueTitle("Hover alpha");
    const second = uniqueTitle("Hover beta");
    await newNote(page, first, `# ${first}\n\n`);
    await newNote(page, second, `# ${second}\n\n`);
    const host = uniqueTitle("Hover host");
    await newNote(page, host, `# ${host}\n\n`);

    const body = bodyField(page);
    await body.click();
    await page.keyboard.press("Control+End");
    await body.type("[[Hover");

    const menu = page.getByRole("listbox", { name: "Link to a note" });
    const rows = menu.getByRole("option");
    await expect(rows.first()).toHaveAttribute("aria-selected", "true");

    // A pointer user reads the highlighted row as the one under the pointer, so moving the mouse moves it.
    await rows.nth(2).hover();
    await expect(rows.nth(2)).toHaveAttribute("aria-selected", "true");
    await expect(rows.first()).toHaveAttribute("aria-selected", "false");
    // And the text still has the focus: hovering a pill must not pull the caret out of the note.
    await expect(body).toBeFocused();

    // A finger is not a mouse. The same event with a touch pointer is what a tap fires first, and the
    // cursor must not follow it, or a phone user would see the selection jump before the click lands.
    await rows.first().dispatchEvent("pointermove", { pointerType: "touch", bubbles: true });
    await expect(rows.nth(2)).toHaveAttribute("aria-selected", "true");
    await expect(rows.first()).toHaveAttribute("aria-selected", "false");
  });

  test("with the menu closed the arrows and Enter are the text's own again", async ({ page }) => {
    scriptDialogs(page);
    await openApp(page);
    const host = uniqueTitle("Plain keys");
    await newNote(page, host, `# ${host}\n\n`);

    const body = bodyField(page);
    await body.click();
    await page.keyboard.press("Control+End");
    await body.type("no menu here");
    await expect(page.getByRole("listbox", { name: "Link to a note" })).toHaveCount(0);
    await page.keyboard.press("Enter");
    await expectBodyWords(page, "no menu here");
  });
});
