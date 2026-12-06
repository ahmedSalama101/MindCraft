import { expect, test, type Page } from "@playwright/test";
import { newNote, openApp, openNote, readWorkspace, scriptDialogs, uniqueTitle, waitForWorkspace } from "./helpers";

/** Read mode is where both of these happen: a rendered note, not the textarea. */
const readMode = async (page: Page) => {
  await page.getByRole("button", { name: "Read", exact: true }).click();
};

const filler = (lines: number) => Array.from({ length: lines }, (_, i) => `Paragraph ${i + 1} of the long note, with enough words in it to take a line or two on a phone.`).join("\n\n");

test.describe("task checkboxes in the reader", () => {
  test("ticking a box writes the marker back to the note, and only that line", async ({ page }) => {
    scriptDialogs(page);
    await openApp(page);
    const title = uniqueTitle("Tasks");
    const content = `# ${title}\n\n- [ ] buy milk\n- [ ] call Ali\n`;
    await newNote(page, title, content);
    await readMode(page);

    const boxes = page.locator(".prose-md input[type=checkbox]");
    await expect(boxes).toHaveCount(2);
    await expect(boxes.first()).toBeEnabled();

    await boxes.first().click();
    await waitForWorkspace(
      page,
      (workspace) => workspace.notes.some((note) => note.title === title && note.content.includes("- [x] buy milk")),
      "the first task ticked in the note itself",
    );
    const stored = (await readWorkspace(page)).notes.find((note) => note.title === title);
    expect(stored?.content, "the second task is not touched").toContain("- [ ] call Ali");
    // The box is redrawn from the note, so it shows the tick the note now holds.
    await expect(boxes.first()).toBeChecked();
    await expect(boxes.nth(1)).not.toBeChecked();
  });

  test("a task inside an embed cannot be ticked", async ({ page }) => {
    scriptDialogs(page);
    await openApp(page);
    const inner = uniqueTitle("Inner tasks");
    await newNote(page, inner, `# ${inner}\n\n- [ ] belongs to the embedded note\n`);
    const host = uniqueTitle("Host note");
    await newNote(page, host, `# ${host}\n\n![[${inner}]]\n`);
    await readMode(page);

    const embedded = page.locator(".embed input[type=checkbox]");
    await expect(embedded).toHaveCount(1);
    await expect(embedded, "another note's marker is not this reader's to write").toBeDisabled();
    expect((await readWorkspace(page)).notes.find((note) => note.title === inner)?.content).toContain("- [ ] belongs to the embedded note");
  });
});

test.describe("a link to a heading", () => {
  test("jumps to the section inside the note it is written in", async ({ page }) => {
    scriptDialogs(page);
    await openApp(page);
    const title = uniqueTitle("Headings");
    await newNote(page, title, `# ${title}\n\n[[${title}#Later section]]\n\n${filler(30)}\n\n## Later section\n\nThe end of the note.\n`);
    await readMode(page);

    const section = page.locator("#h-later-section");
    await expect(section).toHaveCount(1);
    await expect(section, "the section starts below the fold").not.toBeInViewport();

    // The link's text is the target's name; the section it means is the attribute beside it.
    await page.locator(`.prose-md [data-wiki="${title}"][data-wiki-heading="Later section"]`).click();
    await expect(section, "the section is what the link lands on").toBeInViewport();
    // Jumping is not opening: the note that was on screen is still the note on screen.
    expect((await readWorkspace(page)).notes.filter((note) => note.title === title)).toHaveLength(1);
  });

  test("opens the other note and lands on its section", async ({ page }) => {
    scriptDialogs(page);
    await openApp(page);
    const target = uniqueTitle("Target note");
    await newNote(page, target, `# ${target}\n\n${filler(30)}\n\n## Target section\n\nThe end of the target note.\n`);
    const source = uniqueTitle("Source note");
    await newNote(page, source, `# ${source}\n\n[[${target}#Target section]]\n`);
    await readMode(page);

    await page.locator(`.prose-md [data-wiki="${target}"][data-wiki-heading="Target section"]`).click();
    const section = page.locator("#h-target-section");
    await expect(section, "the note that opened is the one the link named").toHaveCount(1);
    await expect(section, "and it is scrolled to the section").toBeInViewport();
  });
});

test.describe("a heading link with no section to land on", () => {
  test("still opens the note, and does not invent one", async ({ page }) => {
    scriptDialogs(page);
    await openApp(page);
    const target = uniqueTitle("Plain note");
    await newNote(page, target, `# ${target}\n\nnothing to jump to here\n`);
    const source = uniqueTitle("Link to nothing");
    await newNote(page, source, `# ${source}\n\n[[${target}#No such section]]\n`);
    await readMode(page);

    await page.locator(`.prose-md [data-wiki="${target}"][data-wiki-heading="No such section"]`).click();
    await expect(page.locator("#h-no-such-section")).toHaveCount(0);
    const notes = (await readWorkspace(page)).notes;
    expect(notes.filter((note) => note.title === target), "no second note was created").toHaveLength(1);
  });
});
