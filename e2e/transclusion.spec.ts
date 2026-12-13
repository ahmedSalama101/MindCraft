import { expect, test } from "@playwright/test";
import { bodyField, expectBodyText, newNote, openApp, openNote, readWorkspace, runsRightToLeft, setMode, uniqueTitle, waitForWorkspace } from "./helpers";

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
  // The new note opens in the mode the app ships in, which is Live: the name is the note's first line, and
  // the first line is read from the source, so the surface is switched the way a person switches it.
  await setMode(page, "edit");
  await expectBodyText(page, new RegExp(`^# ${missing}`));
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
  await expect(bodyField(page)).toBeVisible();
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

/**
 * Direction is the part of an embed a screenshot cannot be trusted for, so it is read off the DOM as the
 * browser computed it. An embed of an Arabic note inside an English one has to read right-to-left, and an
 * embed of an English note inside an Arabic one has to read left-to-right; inheriting the host's direction
 * gets both of those wrong.
 */
const direction = (page: import("@playwright/test").Page, selector: string) =>
  // The *resolved* direction, which is what a person reads: `getComputedStyle().direction` returns the CSS
  // property, and a block that resolves its own direction from its own first strong character
  // (`unicode-bidi: plaintext`) still reports the container's value there. `:dir()` is the one that answers
  // "which way does this text run".
  page.locator(selector).first().evaluate((el) => (el.matches(":dir(rtl)") ? "rtl" : "ltr"));

test("an embed of an Arabic note reads right-to-left inside an English note", async ({ page }) => {
  await openApp(page);
  const arabic = uniqueTitle("ملاحظة عربية");
  await newNote(page, arabic, "# ملاحظة عربية\n\nهذا نص عربي داخل الملاحظة، وفيه كلمة English في المنتصف.\n");
  const host = uniqueTitle("English host");
  await newNote(page, host, `An English paragraph in the host note.\n\n![[${arabic}]]\n`);

  await readMode(page);
  expect(await runsRightToLeft(page.locator(".prose-md > p").first()), "the host is English").toBe(false);
  expect(await direction(page, ".embed"), "the box follows the embedded note").toBe("rtl");
  expect(await direction(page, ".embed-caption")).toBe("rtl");
  expect(await direction(page, ".embed-body")).toBe("rtl");
  expect(await direction(page, ".embed-body p"), "the embedded paragraph itself").toBe("rtl");
});

test("an embed of an English note reads left-to-right inside an Arabic note", async ({ page }) => {
  await openApp(page);
  const english = uniqueTitle("English embedded");
  await newNote(page, english, "# English embedded\n\nThis paragraph is English.\n");
  const host = uniqueTitle("مضيف عربي");
  await newNote(page, host, `هذا نص عربي في الملاحظة المضيفة.\n\n![[${english}]]\n`);

  await readMode(page);
  // The host's own paragraph, read off the line: each block resolves its own direction now, so the container
  // is not the thing that is Arabic - the paragraph in it is, and it shows in where the glyphs landed.
  expect(await runsRightToLeft(page.locator(".prose-md > p").first()), "the host is Arabic").toBe(true);
  expect(await direction(page, ".embed")).toBe("ltr");
  expect(await direction(page, ".embed-caption")).toBe("ltr");
  expect(await direction(page, ".embed-body p")).toBe("ltr");
});

test("the app's own line in a missing-note embed keeps its own direction", async ({ page }) => {
  await openApp(page);
  const host = uniqueTitle("مضيف عربي مفقود");
  await newNote(page, host, `هذا نص عربي في المضيف.\n\n![[ملاحظة غير موجودة]]\n`);

  await readMode(page);
  expect(await direction(page, ".embed-missing"), "the box takes the Arabic title's direction").toBe("rtl");
  expect(await direction(page, ".embed-missing .embed-note"), "the English sentence stays left-to-right").toBe("ltr");
});

test("a nested embed follows its own note's language, not the outer embed's", async ({ page }) => {
  await openApp(page);
  const arabic = uniqueTitle("عربي متداخل");
  await newNote(page, arabic, "# عربي متداخل\n\nنص عربي في الطبقة الثانية.\n");
  const wrapper = uniqueTitle("English wrapper");
  await newNote(page, wrapper, `English wrapper body.\n\n![[${arabic}]]\n`);
  const host = uniqueTitle("English host nested");
  await newNote(page, host, `English host.\n\n![[${wrapper}]]\n`);

  await readMode(page);
  const outer = page.locator(".embed").first();
  expect(await outer.evaluate((el) => getComputedStyle(el).direction)).toBe("ltr");
  const inner = outer.locator(".embed").first();
  expect(await inner.evaluate((el) => getComputedStyle(el).direction), "the nested box follows the Arabic note").toBe("rtl");
});
