import { expect, test } from "@playwright/test";
import { goToSection, openApp, readWorkspace, seedNote, uniqueTitle } from "./helpers";

/**
 * The custom colour slot, end to end: what the person picks is what the note keeps.
 *
 * The promise is exact, so the assertion is exact: the note's own record must hold that `#rrggbb` and nothing
 * near it, and the row's dot must be drawn in it. A picker that stores a hue, or a rounded colour, or the
 * preset closest to it, fails here.
 */
test.use({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, hasTouch: true, isMobile: true });

test("a colour picked in the picker is the colour the note keeps", async ({ page }) => {
  await openApp(page);
  const title = uniqueTitle("Picker");
  await seedNote(page, title, `# ${title}\n\nbody\n`);

  const dot = page.getByRole("button", { name: `Colour for ${title}` }).first();
  await dot.click();
  await page.getByTestId("colour-custom").click();

  // The hex field is the deterministic way to choose a colour: a wheel drag is pixels.
  const field = page.getByLabel("Colour hex");
  await expect(field).toBeVisible();
  await field.fill("#c2410c");
  await field.blur();
  await page.keyboard.press("Escape");
  await page.waitForTimeout(500);

  // Stored exactly, in the note's own frontmatter.
  await expect
    .poll(async () => (await readWorkspace(page)).notes.find((note) => note.title === title)?.content ?? "", { timeout: 10_000 })
    .toContain("#c2410c");

  // And drawn in it: the dot the palette came from.
  const painted = await dot.evaluate((el) => getComputedStyle(el).backgroundColor);
  expect(painted, "the dot takes the colour that was picked").toBe("rgb(194, 65, 12)");
});
