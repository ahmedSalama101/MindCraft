import { expect, test } from "@playwright/test";
import { goToSection, openApp, seedNote, uniqueTitle } from "./helpers";

/**
 * The way back out. The importer reads an Obsidian vault; this button writes one, and the claim is exact: every
 * note is a .md file inside its folder, in a .zip that another app can open.
 *
 * The archive is stored rather than deflated (lib/zip.ts), so the file names and the note bodies are readable in
 * the downloaded bytes: this reads the real download, not a summary of it.
 */
test("the export writes one .md per note, in its folder", async ({ page }) => {
  await openApp(page);
  const title = uniqueTitle("Exported");
  await seedNote(page, title, `# ${title}\n\nthe body of an exported note\n`);

  await goToSection(page, "Settings");
  const button = page.getByTestId("export-vault");
  await expect(button).toBeVisible();
  await expect(button).toContainText("Export as Markdown files");

  const download = await Promise.all([page.waitForEvent("download"), button.click()]).then(([d]) => d);
  expect(download.suggestedFilename()).toMatch(/^MindCraft vault \d{4}-\d{2}-\d{2}\.zip$/);
  const path = await download.path();
  expect(path, "the browser saved the archive").toBeTruthy();

  const { readFileSync } = await import("node:fs");
  const bytes = readFileSync(path!);
  const asText = bytes.toString("latin1");
  // The file's own name inside the archive, and the note's words in it.
  expect(asText, "the note is a file in the archive").toContain(`${title}.md`);
  expect(asText, "the note's body is in the archive").toContain("the body of an exported note");
  // A zip starts with a local file header and ends with the end-of-central-directory record.
  expect(bytes.subarray(0, 4).toString("hex")).toBe("504b0304");
  expect(asText).toContain("PK\u0005\u0006");
});
