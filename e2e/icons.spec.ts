import { expect, test } from "@playwright/test";
import { openApp } from "./helpers";

/**
 * The tab bar used to be five Unicode glyphs. Glyphs are text: they inherit the font size and the font,
 * they render differently on every platform, and one of them was an emoji. The sprite replaces them, and
 * the thing a swap can quietly break is the accessible name, because the glyph was the only visible thing
 * in the cell besides a small label.
 *
 * This asserts the outcome a person and a screen reader both depend on: every tab still has its name, and
 * every tab now draws a real icon rather than a character.
 */
test("every tab draws an icon and keeps its name", async ({ page }) => {
  await openApp(page);
  const expected: [string, string][] = [
    ["Notes", "notes"],
    ["Search", "search"],
    ["Graph", "graph"],
    ["AI", "ai"],
    ["More", "settings"],
  ];
  for (const [label, symbol] of expected) {
    const button = page.getByRole("navigation").getByRole("button", { name: new RegExp(`^${label}$`) });
    await expect(button).toBeVisible();
    const icon = button.locator("svg use");
    await expect(icon).toHaveAttribute("href", new RegExp(`#${symbol}$`));
    const box = await button.boundingBox();
    expect(box && box.height).toBeGreaterThanOrEqual(44);
  }
});
