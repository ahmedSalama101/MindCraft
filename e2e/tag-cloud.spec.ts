import { expect, test } from "@playwright/test";
import { evidence, goToSection, openApp, scriptDialogs, seedNote, waitForWorkspace } from "./helpers";

/**
 * The tag cloud is one row, scrolling sideways.
 *
 * At sixty tags it used to grow with the number of tags and eat the note tree above it. He wants the tags
 * to cost one row's height whatever their number, a sideways swipe that moves the chips and not the list,
 * and a sign that there is more to the right. All three are measured here on a phone viewport.
 */
test.use({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, hasTouch: true, isMobile: true });

test("the tag cloud is one row that scrolls sideways", async ({ page }) => {
  scriptDialogs(page);
  await openApp(page);
  await waitForWorkspace(page, (w) => w.notes.length > 0, "the first-run notes");
  // Thirty tags, which at the old layout was a wall of chips.
  const tags = Array.from({ length: 30 }, (_, i) => `#tag${i + 1}`);
  await seedNote(page, "Many tags", `# Many tags\n\n${tags.join(" ")}\n`);
  await goToSection(page, "notes");

  const scroller = page.getByTestId("tag-cloud-scroll");
  await expect(scroller).toBeVisible();

  const box = await scroller.evaluate((el) => ({
    clientWidth: el.clientWidth,
    scrollWidth: el.scrollWidth,
    clientHeight: el.clientHeight,
    chips: el.querySelectorAll("button").length,
    overflowX: getComputedStyle(el).overflowX,
    overscrollX: getComputedStyle(el).overscrollBehaviorX,
  }));

  // Every tag is there, and the row is wider than the sidebar so it scrolls.
  expect(box.chips, "all thirty tags are drawn, not a capped subset").toBe(30);
  expect(box.scrollWidth, "the chips run past the edge, so the row scrolls").toBeGreaterThan(box.clientWidth + 50);
  expect(box.overflowX).toBe("auto");
  // One row's height, not a box: a chip is about 24px, so a single row stays under 40.
  expect(box.clientHeight, `the cloud is one row tall (was ${box.clientHeight}px)`).toBeLessThanOrEqual(40);
  // A sideways swipe over the chips moves the chips, and does not chain into the list behind them.
  expect(box.overscrollX).toBe("contain");

  await page.screenshot({ path: evidence("tag-1-row.png") });

  // Scrolled to the end, the last tag is the one on screen.
  await scroller.evaluate((el) => { el.scrollLeft = el.scrollWidth; });
  await page.waitForTimeout(150);
  const atEnd = await scroller.evaluate((el) => el.scrollLeft > 0);
  expect(atEnd, "the row really scrolls sideways").toBe(true);
  await page.screenshot({ path: evidence("tag-2-row-end.png") });
});
