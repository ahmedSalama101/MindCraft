import { expect, test } from "@playwright/test";
import { newNote, openApp, readWorkspace, scriptDialogs, uniqueTitle, waitForWorkspace } from "./helpers";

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

    const body = page.getByPlaceholder(/Start writing/);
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
    await expect(body).toHaveValue(new RegExp(`\\[\\[${chosen}\\]\\] and more$`));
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

    const body = page.getByPlaceholder(/Start writing/);
    await body.click();
    await page.keyboard.press("Control+End");
    await body.type("[[Escape");

    const menu = page.getByRole("listbox", { name: "Link to a note" });
    await expect(menu).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(menu).toHaveCount(0);
    // Escape closes the menu, not the note: the text is exactly what was typed.
    await expect(body).toHaveValue(/\[\[Escape$/);

    // Another character is a new query, so the menu is back with its cursor at the top.
    await body.type(" ");
    await expect(menu).toBeVisible();
    await expect(menu.getByRole("option").first()).toHaveAttribute("aria-selected", "true");
  });

  test("with the menu closed the arrows and Enter are the text's own again", async ({ page }) => {
    scriptDialogs(page);
    await openApp(page);
    const host = uniqueTitle("Plain keys");
    await newNote(page, host, `# ${host}\n\n`);

    const body = page.getByPlaceholder(/Start writing/);
    await body.click();
    await page.keyboard.press("Control+End");
    await body.type("no menu here");
    await expect(page.getByRole("listbox", { name: "Link to a note" })).toHaveCount(0);
    await page.keyboard.press("Enter");
    await expect(body).toHaveValue(/no menu here\n$/);
  });
});
