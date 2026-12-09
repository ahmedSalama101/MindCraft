import { expect, test } from "@playwright/test";
import { openApp, openNote, seedNote, uniqueTitle } from "./helpers";

/**
 * The note's edge tab, the strip down the sheet's left side. It was drawn from the folder alone, so a note
 * with its own colour showed that colour on its row and in the graph and the folder's colour on its own tab.
 * The tab and the row dot have to agree, because they are the same question asked twice.
 */
test("the edge tab takes the note's own colour, the same one the row dot takes", async ({ page }) => {
  await openApp(page);
  const title = uniqueTitle("Edge colour");
  await seedNote(page, title, `---\ncolor: 30\n---\n\n# ${title}\n\nbody\n`);
  await openNote(page, title);

  const dot = page.getByRole("button", { name: `Colour for ${title}` });
  const tab = page.locator("[data-edge-tab]");
  await expect(tab, "the open note has its tab on the sheet's edge").toHaveCount(1);
  const background = (locator: typeof tab) => locator.evaluate((el) => getComputedStyle(el).backgroundColor);
  const dotColour = await background(dot);
  expect(dotColour, "the row dot is drawn in the note's own colour").not.toBe("rgba(0, 0, 0, 0)");
  await expect.poll(() => background(tab), { message: "the tab is drawn in the note's colour, not the folder's or the accent" }).toBe(dotColour);
});
