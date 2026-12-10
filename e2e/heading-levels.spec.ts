import { expect, test } from "@playwright/test";
import { newNote, openApp, scriptDialogs, uniqueTitle, bodyField, expectBodyText } from "./helpers";

/**
 * The outline stopped at four levels and kept a heading's closing hashes, so a note that used h5 or h6 had
 * places the reader could not jump to, and a heading written `## Title ##` was listed as "Title ##".
 *
 * Both are visible in the outline and in the `[[` menu, so both are asserted here rather than in the unit
 * test alone: the unit test says what the scanner returns, this says what a person sees.
 */
test.describe("heading levels and closing hashes", () => {
  test("the outline lists h5 and h6, and drops the closing hashes from the name", async ({ page }) => {
    scriptDialogs(page);
    await openApp(page);
    const title = uniqueTitle("Deep headings");
    await newNote(page, title, `# Top\n\n##### Five\n\n###### Six\n\n## Closed ##\n`);

    await page.getByRole("button", { name: "Outline" }).click();
    // The outline is a list of rows, each a level badge and the heading's name.
    const outline = page.getByRole("list", { name: "Outline" });
    await expect(outline.getByText("Five", { exact: true })).toBeVisible();
    await expect(outline.getByText("Six", { exact: true })).toBeVisible();
    // The name is the words, not the punctuation that closed the line.
    await expect(outline.getByText("Closed", { exact: true })).toBeVisible();
    await expect(outline.getByText("Closed ##", { exact: true })).toHaveCount(0);
  });

  test("the [[ menu offers an h5 heading and links to it by name", async ({ page }) => {
    scriptDialogs(page);
    await openApp(page);
    const target = uniqueTitle("Deep target");
    await newNote(page, target, `# ${target}\n\n##### Deep point\n`);
    const source = uniqueTitle("Deep source");
    await newNote(page, source, `# ${source}\n\nsee `);

    const body = bodyField(page);
    await body.click();
    await page.keyboard.press("Control+End");
    await body.type(`[[${target}#`);

    // Scoped to the bar by its name, and found by its text rather than by role: the bar's rows are
    // buttons today and listbox options once the keyboard work lands, and this case is about the heading
    // being offered at all.
    const menu = page.getByLabel("Link to a note");
    await expect(menu.getByText("Deep point", { exact: true })).toBeVisible();
    await menu.getByText("Deep point", { exact: true }).click();
    await expectBodyText(page, new RegExp(`\\[\\[${target}#Deep point\\]\\]$`));
  });
});
