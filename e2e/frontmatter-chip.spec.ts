import { expect, test } from "@playwright/test";
import { bodyField, noteRow, openApp, scriptDialogs, seedNote, uniqueTitle } from "./helpers";

/**
 * A note's properties are drawn as one chip, not as the `---` block they are stored as.
 *
 * This was broken: the fold spanned lines, the live-preview layer was a view plugin, and CodeMirror refuses a
 * line-break replacement from a plugin, so every note with frontmatter threw and the app's error boundary took
 * the page. The spec opens such a note and fails on a page error, which is what a person would have seen.
 */
test.describe("a note with properties", () => {
  test("opens, draws its properties as one chip, and keeps the body", async ({ page }, testInfo) => {
    const errors: string[] = [];
    page.on("pageerror", (error) => errors.push(error.message));
    scriptDialogs(page);
    await openApp(page);

    const title = uniqueTitle("Chip check");
    await seedNote(
      page,
      title,
      `---\ntags: [work, idea]\nstatus: draft\ncssclasses: wide\n---\n\n# ${title}\n\nThe body starts here.\n`,
    );
    await noteRow(page, title).first().click();

    const body = bodyField(page);
    await expect(body, "a note with properties must open, not take the page down").toBeVisible();
    await expect(body).toContainText(/3 properties/i);
    await expect(body).toContainText("The body starts here.");
    // The block itself is folded: no dashes on screen, and the caret is at the top where a note opens.
    expect(await body.innerText(), "the raw frontmatter must not be drawn").not.toMatch(/^---/m);
    expect(errors, "no page error while drawing the note").toEqual([]);

    await page.screenshot({ path: testInfo.outputPath("frontmatter-chip.png") });
  });
});
