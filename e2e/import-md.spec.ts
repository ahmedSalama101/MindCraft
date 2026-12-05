import { expect, test } from "@playwright/test";
import { writeFile } from "node:fs/promises";
import { goToSection, noteRow, openApp, scriptDialogs, uniqueTitle } from "./helpers";

/**
 * A plain .md file becomes a note, and a note has a size limit.
 *
 * When the file is larger than that limit the import used to cut it at the limit in silence: the end of
 * the document was gone and nothing said so. The person was left believing the whole file had come in.
 */
test.describe("importing a plain markdown file", () => {
  test("a file larger than a note can hold says the end was cut off", async ({ page }, testInfo) => {
    scriptDialogs(page);
    await openApp(page);

    const title = uniqueTitle("Oversized markdown");
    // One character over the note limit, so the cut is provable: the note is one shorter than the file.
    const text = `# ${title}\n` + "x".repeat(2_000_000);
    const path = testInfo.outputPath(`${title}.md`);
    await writeFile(path, text, "utf8");

    await goToSection(page, "More");
    const chooserPromise = page.waitForEvent("filechooser");
    await page.getByRole("button", { name: "Import backup or .md file" }).click();
    const chooser = await chooserPromise;
    await chooser.setFiles(path);

    await expect(noteRow(page, title)).toBeVisible();
    await expect(page.getByText(/cut off/)).toBeVisible();
  });
});
