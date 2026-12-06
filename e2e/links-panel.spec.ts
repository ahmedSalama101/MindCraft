import { expect, test } from "@playwright/test";
import { newNote, openApp, openEditorMenu, openNote, scriptDialogs, uniqueTitle } from "./helpers";

/**
 * The links panel used to answer one question - who links here - and nothing else. A note's own links were
 * only visible by reading its body, and a note that names another in plain text was invisible to both.
 */
test("the links panel shows what this note links to, and who names it without linking", async ({ page }) => {
  scriptDialogs(page);
  await openApp(page);
  const target = uniqueTitle("Panel target");
  await newNote(page, target, `# ${target}\n\n`);
  const mentioner = uniqueTitle("Panel mention");
  await newNote(page, mentioner, `# ${mentioner}\n\nsee the ${target} for the details\n`);
  const source = uniqueTitle("Panel source");
  await newNote(page, source, `# ${source}\n\n[[${target}]] and [[Not written yet]]\n`);

  await openNote(page, source);
  await openEditorMenu(page);
  await page.getByRole("button", { name: "Links and backlinks", exact: true }).click();
  const panel = page.getByRole("region", { name: "Links" });

  // What this note points at, including the target that has no note yet.
  await expect(panel.getByText("Links from this note")).toBeVisible();
  await expect(panel.getByRole("button", { name: target, exact: true })).toBeVisible();
  await expect(panel.getByText("not written yet", { exact: true })).toBeVisible();

  // Mentions are of the note in front of you, so the target is the one that has one: the mentioner names
  // it in plain text without linking to it.
  await openNote(page, target);
  await openEditorMenu(page);
  await page.getByRole("button", { name: "Links and backlinks", exact: true }).click();
  const targetPanel = page.getByRole("region", { name: "Links" });
  await expect(targetPanel.getByText("Mentions")).toBeVisible();
  await expect(targetPanel.getByRole("button", { name: mentioner, exact: true })).toBeVisible();

  // And the row opens the note that names it.
  await targetPanel.getByRole("button", { name: mentioner, exact: true }).click();
  await expect(page.getByPlaceholder(/Start writing/)).toHaveValue(new RegExp(`^# ${mentioner}`));
});

test("a note that links here is a backlink, not a mention", async ({ page }) => {
  scriptDialogs(page);
  await openApp(page);
  const target = uniqueTitle("Backlink target");
  await newNote(page, target, `# ${target}\n\n`);
  const linker = uniqueTitle("Backlink source");
  await newNote(page, linker, `# ${linker}\n\n[[${target}]]\n`);

  await openNote(page, target);
  await openEditorMenu(page);
  await page.getByRole("button", { name: "Links and backlinks", exact: true }).click();
  const panel = page.getByRole("region", { name: "Links" });
  await expect(panel.getByText("Linked from")).toBeVisible();
  await expect(panel.getByRole("button").filter({ has: page.getByText(linker, { exact: true }) })).toBeVisible();
  // It is listed once, under backlinks, and not again as a mention.
  await expect(panel.getByText("No other note names this one without linking to it.")).toBeVisible();
});
