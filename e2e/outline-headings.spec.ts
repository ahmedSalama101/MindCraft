import { expect, test } from "@playwright/test";
import { newNote, openApp, readWorkspace, scriptDialogs, uniqueTitle, waitForWorkspace } from "./helpers";

/**
 * Two things a note's headings feed: the outline, and the `[[` autocomplete.
 *
 * Both used to read the raw text, so a `#` line inside a fenced code block counted as a heading - the
 * outline listed it and jumping to it landed on a line that renders as code. The link scanner has always
 * skipped code; these two now read through the same mask.
 */
test.describe("headings", () => {
  test("the outline skips a heading inside a code block", async ({ page }) => {
    scriptDialogs(page);
    await openApp(page);
    const title = uniqueTitle("Outline fences");
    const content = `# ${title}\n\n## Visible\n\n\`\`\`sh\n# not a heading\n\`\`\`\n\n## Also visible\n`;
    await newNote(page, title, content);

    // The editor's own Outline button, which is on screen at this width.
    await page.getByRole("button", { name: "Outline", exact: true }).click();
    await expect(page.getByRole("button", { name: "Visible", exact: true })).toBeVisible();
    await expect(page.getByRole("button", { name: "Also visible", exact: true })).toBeVisible();
    await expect(page.getByRole("button", { name: "not a heading", exact: true })).toHaveCount(0);
  });

  test("typing [[Note# offers that note's headings and links to the one chosen", async ({ page }) => {
    scriptDialogs(page);
    await openApp(page);
    const target = uniqueTitle("Heading target");
    await newNote(page, target, `# ${target}\n\n## Methods\n\n\`\`\`\n# code only\n\`\`\`\n`);
    const source = uniqueTitle("Heading source");
    await newNote(page, source, `# ${source}\n\nsee `);

    const body = page.getByPlaceholder(/Start writing/);
    await body.click();
    await page.keyboard.press("Control+End");
    await body.type(`[[${target}#`);

    // The heading inside the fence is not offered; the real one is.
    await expect(page.getByRole("button", { name: "Methods", exact: true })).toBeVisible();
    await expect(page.getByRole("button", { name: "code only", exact: true })).toHaveCount(0);

    await page.getByRole("button", { name: "Methods", exact: true }).click();
    await expect(body).toHaveValue(new RegExp(`\\[\\[${target}#Methods\\]\\]$`));
    await waitForWorkspace(
      page,
      (workspace) => workspace.notes.some((note) => note.title === source && note.content.includes(`[[${target}#Methods]]`)),
      "the heading link in the note",
    );
  });

  test("the alias row leaves the caret where the visible text goes", async ({ page }) => {
    scriptDialogs(page);
    await openApp(page);
    const target = uniqueTitle("Alias target");
    await newNote(page, target, `# ${target}\n\n`);
    const source = uniqueTitle("Alias source");
    await newNote(page, source, `# ${source}\n\n`);

    const body = page.getByPlaceholder(/Start writing/);
    await body.click();
    await page.keyboard.press("Control+End");
    await body.type(`[[${target.slice(0, 8)}`);
    await page.getByRole("button", { name: /with different text/ }).first().click();
    await expect(body).toHaveValue(new RegExp(`\\[\\[${target}\\|\\]\\]$`));
    // Typed text lands before the closing brackets, which is the point of the alias row.
    await body.type("shown");
    await expect(body).toHaveValue(new RegExp(`\\[\\[${target}\\|shown\\]\\]$`));
    expect((await readWorkspace(page)).notes.find((n) => n.title === source)).toBeTruthy();
  });
});
