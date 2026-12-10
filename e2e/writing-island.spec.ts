import { expect, test } from "@playwright/test";
import { newNote, openApp, openNote, readWorkspace, reloadApp, scriptDialogs, seedNote, uniqueTitle, bodyField, expectBodyText, caretTo, caretToEnd, expectBodyWords, bodyText } from "./helpers";

/** A real 1x1 PNG, not four bytes with a PNG signature: the reader has only drawn the picture if the
 *  browser decoded it, and a broken file also produces an <img>. */
const PNG = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==",
  "base64",
);

test.describe("writing island", () => {
  test.use({ viewport: { width: 390, height: 844 } });

  test("at 390 every formatting tool fits, is readable, and changes the note", async ({ page }) => {
    scriptDialogs(page);
    await openApp(page);
    const title = uniqueTitle("Island tools");
    await newNote(page, title, "plain text\n", { expectRow: false });
    const tools = page.getByRole("toolbar", { name: "Formatting" });
    await expect(tools).toBeVisible();
    const rows = await tools.locator("button").evaluateAll((buttons) => buttons.map((button) => {
      const r = button.getBoundingClientRect();
      const s = getComputedStyle(button);
      return { top: r.top, left: r.left, right: r.right, width: r.width, height: r.height, font: parseFloat(s.fontSize), name: button.getAttribute("aria-label") || button.textContent };
    }));
    expect(rows.length).toBeGreaterThan(0);
    expect(new Set(rows.map((r) => Math.round(r.top))).size, "two formatting rows").toBe(2);
    for (const row of rows) {
      expect(row.name).toBeTruthy();
      expect(row.left).toBeGreaterThanOrEqual(0);
      expect(row.right).toBeLessThanOrEqual(390);
      expect(row.width).toBeGreaterThanOrEqual(30);
      expect(row.height).toBeGreaterThanOrEqual(40);
      expect(row.font).toBeGreaterThanOrEqual(12);
    }
    expect(await tools.evaluate((el) => el.scrollWidth <= el.clientWidth), "no horizontal toolbar scroll").toBe(true);
    // The bar's geometry is a contract, not an accident: two rows, 342 wide, 160 tall, every tool 44x44. A
    // seventh control per row and a Heading menu are what fits inside it; a fourth row is what does not.
    const islandBox = (await tools.locator("..").boundingBox())!;
    expect(Math.round(islandBox.width), "the island is 342 wide").toBe(342);
    expect(Math.round(islandBox.height), "the island is 160 tall").toBe(160);
    for (const row of rows) {
      expect(row.width, `${row.name} is a 44px target`).toBe(44);
      expect(row.height, `${row.name} is a 44px target`).toBe(44);
    }
    const body = bodyField(page);
    // Image opens the file picker and Heading opens the six-level menu, so neither writes into the note on
    // its own; both have their own test below. Every other tool is one tap that must change the note.
    const names = (await tools.getByRole("button").evaluateAll((buttons) => buttons.map((b) => b.getAttribute("aria-label") || b.textContent || ""))).filter((n) => n !== "Image" && n !== "Heading");
    for (const name of names) {
      await body.fill("plain text\n");
      await caretTo(page, 0, 5);
      await tools.getByRole("button", { name, exact: true }).click();
      await expect
        .poll(async () => bodyText(page), { message: `${name} must edit, not be a dead button` })
        .not.toBe("plain text\n");
    }
    // The old inline scroller must be removed, not hidden by a media query.
    await expect(page.locator("main .safe-b.overflow-x-auto")).toHaveCount(0);
    await page.screenshot({ path: test.info().outputPath("island-390.png") });
    const navigation = tools.locator("..").getByRole("button");
    for (const button of await navigation.all()) {
      const box = await button.boundingBox();
      expect(box, "every island control must have a readable, clickable box").not.toBeNull();
      expect(box!.x, "navigation stays inside the left edge").toBeGreaterThanOrEqual(0);
      expect(box!.x + box!.width, "navigation stays inside the right edge, including Read and Undo").toBeLessThanOrEqual(390);
    }
  });

  test("read mode contracts; standard motion and reduced motion obey the tokens", async ({ page }) => {
    scriptDialogs(page);
    await openApp(page);
    const title = uniqueTitle("Island motion");
    await newNote(page, title, "plain text\n", { expectRow: false });
    const tools = page.getByRole("toolbar", { name: "Formatting" });
    const island = tools.locator("..");
    const editHeight = (await island.boundingBox())!.height;
    const timing = await tools.evaluate((el) => ({ duration: getComputedStyle(el).animationDuration, token: getComputedStyle(el).getPropertyValue("--motion-standard").trim() }));
    const seconds = (s: string) => s.endsWith("ms") ? parseFloat(s) / 1000 : parseFloat(s);
    expect(seconds(timing.duration)).toBe(seconds(timing.token));
    await page.getByRole("button", { name: "Read", exact: true }).click();
    await expect(tools).toHaveCount(0);
    const readIsland = page.getByRole("button", { name: "Back to notes", exact: true }).locator("../..");
    expect((await readIsland.boundingBox())!.height).toBeLessThan(editHeight);
    await page.emulateMedia({ reducedMotion: "reduce" });
    await page.getByRole("button", { name: "Edit", exact: true }).click();
    const reduced = await tools.evaluate((el) => ({ animation: getComputedStyle(el).animationDuration, transition: getComputedStyle(el.parentElement!).transitionDuration }));
    expect(seconds(reduced.animation)).toBeLessThanOrEqual(0.001);
    expect(seconds(reduced.transition)).toBeLessThanOrEqual(0.001);
  });

  test("undo is absent in a fresh session and appears after editing; Code block works from More", async ({ page }) => {
    scriptDialogs(page);
    await openApp(page);
    const title = uniqueTitle("Island undo");
    await newNote(page, title, "plain text\n", { expectRow: false });
    await reloadApp(page);
    await openNote(page, title);
    const undo = page.getByRole("button", { name: "Undo last change", exact: true });
    await expect(undo).toHaveCount(0);
    const body = bodyField(page);
    await body.fill("changed text\n");
    await expect(undo).toBeVisible();
    await undo.click();
    await expectBodyText(page, "plain text\n");
    // Undoing a whole-body replace puts the text back with that range selected, and the Code block command
    // wraps whatever is selected. Whether that selection survives the undo is a timing question, and it is what
    // made this test intermittent: it passed alone and failed inside a full run. The caret is placed at the end
    // of the note here, so the command inserts a block instead of wrapping a line that may or may not be
    // selected.
    await caretToEnd(page);
    await expect(page.getByRole("button", { name: "More actions", exact: true })).toBeVisible();
    await page.getByRole("button", { name: "More actions", exact: true }).click();
    await page.getByRole("button", { name: "Code block", exact: true }).click();
    // The fences are markdown: live preview draws the code block rather than the backticks, so the note is
    // what is checked, and the words on screen.
    await expect
      .poll(async () => (await readWorkspace(page)).notes.find((n) => n.title === title)?.content ?? "", { message: "the code block in the note" })
      .toMatch(/```\ncode\n```/);
    await expectBodyWords(page, "code");
  });

  test("one Heading control carries all six levels and replaces a marker instead of stacking one", async ({ page }) => {
    scriptDialogs(page);
    await openApp(page);
    const title = uniqueTitle("Island headings");
    await newNote(page, title, "plain text\n", { expectRow: false });
    const tools = page.getByRole("toolbar", { name: "Formatting" });
    const body = bodyField(page);
    const heading = tools.getByRole("button", { name: "Heading", exact: true });
    await expect(heading).toHaveAttribute("aria-haspopup", "menu");
    await expect(heading).toHaveAttribute("aria-expanded", "false");
    await caretTo(page, 0);
    await heading.click();
    const menu = page.getByRole("menu", { name: "Heading level" });
    await expect(menu).toBeVisible();
    await expect(heading).toHaveAttribute("aria-expanded", "true");
    await expect(menu.getByRole("menuitem")).toHaveCount(6);
    await menu.getByRole("menuitem", { name: "Heading 3", exact: true }).click();
    await expectBodyText(page, "### plain text\n");
    await expect(menu).toHaveCount(0);
    // The same line at another level: the marker is replaced, not doubled.
    await heading.click();
    await menu.getByRole("menuitem", { name: "Heading 5", exact: true }).click();
    await expectBodyText(page, "##### plain text\n");
    await heading.click();
    await page.keyboard.press("Escape");
    await expect(menu).toHaveCount(0);
    await heading.click();
    await expect(menu).toBeVisible();
    await body.click();
    await expect(menu).toHaveCount(0);
  });

  test("the bar keeps its geometry, and the Image tool still lands at the caret", async ({ page }) => {
    scriptDialogs(page);
    await openApp(page);
    const title = uniqueTitle("Island live");
    await newNote(page, title, "before\nafter\n", { expectRow: false });
    const tools = page.getByRole("toolbar", { name: "Formatting" });
    const body = bodyField(page);
    // There is one editing surface now, so there is no mode to switch into: the note opens on it.
    // Live is the mode with rendered blocks around the block being typed.

    const islandBox = (await tools.locator("..").boundingBox())!;
    expect(Math.round(islandBox.width), "the island is 342 wide in live").toBe(342);
    expect(Math.round(islandBox.height), "the island is 160 tall in live").toBe(160);
    const sizes = await tools.getByRole("button").evaluateAll((buttons) => buttons.map((b) => {
      const r = b.getBoundingClientRect();
      return { name: b.getAttribute("aria-label"), width: Math.round(r.width), height: Math.round(r.height), top: Math.round(r.top) };
    }));
    for (const row of sizes) {
      expect(row.width, `${row.name} is a 44px target in live`).toBe(44);
      expect(row.height, `${row.name} is a 44px target in live`).toBe(44);
    }
    expect(new Set(sizes.map((r) => r.top)).size, "two rows in live").toBe(2);

    // The Heading menu is a writing tool: it opens here, where the bar is, and acts on the line the caret is
    // on, so the caret has to be in the note before the menu is asked for.
    await caretTo(page, 0);
    await tools.getByRole("button", { name: "Heading", exact: true }).click();
    const menu = page.getByRole("menu", { name: "Heading level" });
    await expect(menu).toBeVisible();
    await menu.getByRole("menuitem", { name: "Heading 2", exact: true }).click();
    await expect
      .poll(async () => (await readWorkspace(page)).notes.find((n) => n.title === title)?.content ?? "", { message: "the heading marker is in the note" })
      .toMatch(/^## before\n/);

    // And the picture lands at the caret, with the caret after it, in this mode too.
    await caretToEnd(page);
    const chooserPromise = page.waitForEvent("filechooser");
    await tools.getByRole("button", { name: "Image", exact: true }).click();
    await (await chooserPromise).setFiles({ name: "live.png", mimeType: "image/png", buffer: PNG });
    const noteText = async () => (await readWorkspace(page)).notes.find((n) => n.title === title)?.content ?? "";
    await expect.poll(noteText, { message: "the reference is in the note" }).toMatch(/!\[\]\(attach:[A-Za-z0-9_-]+\)/);
    await page.keyboard.type("typed ");
    await expect
      .poll(noteText, { message: "typing after the insert lands after the picture" })
      .toMatch(/!\[\]\(attach:[A-Za-z0-9_-]+\)\ntyped /);

    // Read mode carries neither the writing bar nor its menu.
    await page.getByRole("button", { name: "Read", exact: true }).click();
    await expect(tools).toHaveCount(0);
    await expect(page.getByRole("menu", { name: "Heading level" })).toHaveCount(0);
  });

  test("an image inserted at the very end of the note leaves the caret after the reference", async ({ page }) => {
    // The case nine out of ten people hit: someone writing at the end of a note adds a picture. The note
    // ends with the reference and a line ending, and a line ending is a unit of its own that no caret can
    // live in, so the caret has to be clamped to the last block that can hold one.
    scriptDialogs(page);
    await openApp(page);
    const title = uniqueTitle("Island end");
    await seedNote(page, title, `# ${title} before`);
    const body = await openNote(page, title);
    const tools = page.getByRole("toolbar", { name: "Formatting" });
    await body.click();
    await page.keyboard.press("ControlOrMeta+End");
    const chooserPromise = page.waitForEvent("filechooser");
    await tools.getByRole("button", { name: "Image", exact: true }).click();
    await (await chooserPromise).setFiles({ name: "end.png", mimeType: "image/png", buffer: PNG });
    const noteText = async () => (await readWorkspace(page)).notes.find((n) => n.title === title)?.content ?? "";
    await expect.poll(noteText, { message: "the reference is in the note" }).toMatch(/!\[\]\(attach:[A-Za-z0-9_-]+\)/);
    await page.keyboard.type(" after");
    await expect
      .poll(noteText, { message: "typing after an insert at the end lands after the picture" })
      .toMatch(/!\[\]\(attach:[A-Za-z0-9_-]+\)\n after/);
  });

  test("an image inserted at the end of the line the caret is on leaves the caret after the reference", async ({ page }) => {
    // The path a person actually takes: click in the block, press End (not Ctrl+End), keep writing, then add
    // a picture. End leaves the caret on the line's last character, and the insert splits that line in two,
    // so the offset the caret comes back to is the line ending between the two halves - a place nothing can
    // be typed. The caret belongs at the end of the reference, in the block the reference is in.
    scriptDialogs(page);
    await openApp(page);
    const title = uniqueTitle("Island end key");
    await seedNote(page, title, `# ${title}\n\nbody words`);
    await openNote(page, title);
    const tools = page.getByRole("toolbar", { name: "Formatting" });

    const noteText = async () => (await readWorkspace(page)).notes.find((n) => n.title.startsWith("Island end key"))?.content ?? "";
    // Into the paragraph with the keyboard, at the start of its line: the caret a click lands on depends on
    // where the browser hit-tests it, and this spec is about what End does from a known place.
    await caretTo(page, ("# " + title + "\n\n").length + 2);
    await page.keyboard.press("End");
    await page.keyboard.type(" before");
    await expect.poll(noteText, { message: "the caret is at the end of the line" }).toMatch(/before$/);

    const chooserPromise = page.waitForEvent("filechooser");
    await tools.getByRole("button", { name: "Image", exact: true }).click();
    await (await chooserPromise).setFiles({ name: "end-key.png", mimeType: "image/png", buffer: PNG });
    await expect.poll(noteText, { message: "the reference is in the note" }).toMatch(/!\[\]\(attach:[A-Za-z0-9_-]+\)/);
    await page.keyboard.type(" after");
    await expect
      .poll(noteText, { message: "typing after the insert lands after the picture, not in front of it" })
      .toMatch(/!\[\]\(attach:[A-Za-z0-9_-]+\)\n after/);
    // The reference keeps its own line: the text typed next starts the line after it, not the line before.
    expect(await noteText(), "the typed text is not in front of the reference").not.toMatch(/ after!\[\]\(attach:/);
  });

  test("typing on the note's title line renames the note", async ({ page }) => {
    // Not a side effect of the caret landing there: the body's first heading is where a note's name is read
    // and typed while the header's title field is hidden, so typing on it has to rename the note
    // (titleFromFirstHeading in components/Editor.tsx, and lib/editor-title.test.ts for the rule itself).
    scriptDialogs(page);
    await openApp(page);
    const title = uniqueTitle("Island title");
    // A note that is nothing but its heading: no line ending after the title line, which is the shape a
    // person starts with. The rule reads the end of the document as a line ending.
    await seedNote(page, title, `# ${title}`);
    await openNote(page, title);
    const seeded = (await readWorkspace(page)).notes.find((n) => n.title === title);
    const noteId = seeded?.id ?? "";
    expect(noteId, "the seeded note is on the device").not.toBe("");
    const note = async () => (await readWorkspace(page)).notes.find((n) => n.id === noteId);

    await caretTo(page, ("# " + title).length);
    await page.keyboard.type(" again");
    await expect
      .poll(async () => (await note())?.title ?? "", { message: "the note takes its name from the line it is typed on" })
      .toBe(`${title} again`);
    expect(await note(), "the note is the same note, renamed, not a second one").toMatchObject({ id: noteId });
  });

  test("the Image tool attaches a picture, and the reader draws it", async ({ page }) => {
    scriptDialogs(page);
    await openApp(page);
    const title = uniqueTitle("Island image");
    await newNote(page, title, "before\nafter\n", { expectRow: false });
    const tools = page.getByRole("toolbar", { name: "Formatting" });
    const body = bodyField(page);
    // The caret is at the start of the second line: the picture belongs there, not at the end of the note.
    await caretTo(page, 7);
    const chooserPromise = page.waitForEvent("filechooser");
    await tools.getByRole("button", { name: "Image", exact: true }).click();
    const chooser = await chooserPromise;
    // The button offers pictures, not every file: the attach item in the menu is the general one.
    await expect(page.locator('input[type="file"][accept="image/*"]')).toHaveCount(1);
    await chooser.setFiles({ name: "pixel.png", mimeType: "image/png", buffer: PNG });
    await expect
      .poll(async () => (await readWorkspace(page)).notes.find((n) => n.title === title)?.content ?? "", { message: "the reference lands where the caret was, not at the end of the note" })
      .toMatch(/^before\n\n!\[\]\(attach:[A-Za-z0-9_-]+\)\nafter\n$/);
    // The caret is just past the reference, so what is typed next is written after the picture. That is the
    // claim, and typing is how a person would check it: the caret itself lives inside the editor.
    await page.keyboard.type("typed ");
    await expect
      .poll(async () => (await readWorkspace(page)).notes.find((n) => n.title === title)?.content ?? "", { message: "typing after the insert lands after the picture" })
      .toMatch(/^before\n\n!\[\]\(attach:[A-Za-z0-9_-]+\)\ntyped after\n$/);
    await page.getByRole("button", { name: "Read", exact: true }).click();
    const img = page.locator("img.attach-img").first();
    await expect(img).toBeVisible();
    await expect
      .poll(async () => img.evaluate((el) => (el as HTMLImageElement).naturalWidth), { message: "the browser decoded the picture, so the reader drew it" })
      .toBeGreaterThan(0);
  });
});

test("End on a note that is only its title line reaches the line end on the first press", async ({ page }) => {
  // The shape a new note starts in: one line, and that line is the note's own title. The header's name field
  // is hidden here, so the line is the only place the name can be typed - and while the two disagreed about
  // who owned the line, the first End stopped short of the line end and the next keystrokes landed inside the
  // title.
  scriptDialogs(page);
  await openApp(page);
  const title = uniqueTitle("Solo end");
  await seedNote(page, title, `# ${title}`);
  await openNote(page, title);
  const noteText = async () => (await readWorkspace(page)).notes.find((n) => n.title.startsWith("Solo end"))?.content ?? "";
  await caretTo(page, 3);
  await page.keyboard.press("End");
  await page.keyboard.type(" X");
  await expect.poll(noteText, { message: "one End reaches the line end, so the text lands after the name" }).toBe(`# ${title} X`);
});
