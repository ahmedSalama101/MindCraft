import { expect, test } from "@playwright/test";
import { newNote, openApp, openNote, readWorkspace, uniqueTitle, waitForWorkspace } from "./helpers";

/**
 * Transclusion in read mode: `![[Target]]` draws the target's body inside the note that embeds it, under
 * a caption that opens the target. `![[Target#Heading]]` draws one section.
 *
 * The whole feature is a render-time expansion of a link, so the tests that matter are the ones about the
 * ways a render can go wrong rather than about the picture: a cycle that would freeze the tab, an embed of
 * a note that was never written, and a note whose text is not an embed at all because it sits in a fence.
 */

const readMode = (page: import("@playwright/test").Page) => page.getByRole("button", { name: "Read", exact: true }).click();

test("an embed shows the target's body under a caption, and the caption opens the target", async ({ page }) => {
  await openApp(page);
  await waitForWorkspace(page, (workspace) => workspace.notes.length > 0, "the seeded notes committed to the device");

  const target = uniqueTitle("Embed target");
  await newNote(page, target, "# Target heading\n\nthe embedded words\n");
  const parent = uniqueTitle("Embed parent");
  const parentBody = `before the embed\n\n![[${target}]]\n\nafter the embed\n`;
  await newNote(page, parent, parentBody);

  await readMode(page);
  const embed = page.locator(".embed");
  await expect(embed, "one embed, one container").toHaveCount(1);
  await expect(embed).toContainText("the embedded words");
  await expect(embed.locator(".embed-caption"), "the caption has to name what is embedded").toContainText(target);
  await expect(page.locator(".prose-md")).toContainText("before the embed");
  await expect(page.locator(".prose-md")).toContainText("after the embed");

  // Drawing an embed is a render, not a write: the parent's bytes are what they were.
  const stored = await readWorkspace(page);
  expect(stored.notes.find((n) => n.title === parent)?.content).toBe(parentBody);

  await embed.locator(".embed-caption [data-wiki]").click();
  await expect(page.getByLabel("Note title"), "the caption opens the note it names").toHaveValue(target);
});

test("a heading embed shows that section and stops at the next heading of the same level", async ({ page }) => {
  await openApp(page);
  const target = uniqueTitle("Section target");
  await newNote(page, target, "# Section target\n\nintro words\n\n## Part\n\nthe part words\n\n### Deeper\n\ndeeper words\n\n## Other\n\nthe other words\n");
  const parent = uniqueTitle("Section parent");
  await newNote(page, parent, `![[${target}#Part]]\n`);

  await readMode(page);
  const embed = page.locator(".embed");
  await expect(embed).toContainText("the part words");
  await expect(embed, "a subsection belongs to the section").toContainText("deeper words");
  await expect(embed, "the next heading of the same level ends the slice").not.toContainText("the other words");
  await expect(embed, "the part above the heading is not in the slice").not.toContainText("intro words");
});

test("an embed of a note that was never written says so, and its create action makes the note", async ({ page }) => {
  await openApp(page);
  const missing = uniqueTitle("Never written");
  const parent = uniqueTitle("Missing parent");
  const parentBody = `before\n\n![[${missing}]]\n\nafter\n`;
  await newNote(page, parent, parentBody);

  await readMode(page);
  const embed = page.locator(".embed");
  await expect(embed).toContainText(/not written yet/i);
  await expect(embed).toContainText(missing);

  const stored = await readWorkspace(page);
  expect(stored.notes.find((n) => n.title === parent)?.content, "a missing embed does not rewrite the parent").toBe(parentBody);

  await embed.getByText("Create it").click();
  await expect(page.getByLabel("Note title")).toHaveValue(missing);
  await waitForWorkspace(page, (workspace) => workspace.notes.some((n) => n.title === missing), "the note the create action made");
});

test("two notes that embed each other render once, say so, and leave the app responsive", async ({ page }) => {
  await openApp(page);
  const a = uniqueTitle("Loop A");
  const b = uniqueTitle("Loop B");
  await newNote(page, a, `A body here\n\n![[${b}]]\n`);
  await newNote(page, b, `B body here\n\n![[${a}]]\n`);

  await openNote(page, a);
  await readMode(page);
  const read = page.locator(".prose-md");
  await expect(read).toContainText("B body here");
  await expect(read).toContainText("Circular embed");
  expect((await read.innerText()).match(/A body here/g)?.length, "the note being read is drawn once").toBe(1);

  // The tab is not hung: the mode switch still works and the body still takes a keystroke.
  await page.getByRole("button", { name: "Edit", exact: true }).click();
  await expect(page.getByPlaceholder(/Start writing/)).toBeVisible();
});

test("an embed inside a fenced code block is text, not an embed", async ({ page }) => {
  await openApp(page);
  const target = uniqueTitle("Fenced target");
  await newNote(page, target, "the embedded words\n");
  const parent = uniqueTitle("Fenced parent");
  await newNote(page, parent, `how to embed:\n\n\`\`\`\n![[${target}]]\n\`\`\`\n`);

  await readMode(page);
  await expect(page.locator(".embed")).toHaveCount(0);
  await expect(page.locator(".prose-md")).toContainText(`![[${target}]]`);
});
