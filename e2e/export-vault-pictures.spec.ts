import { expect, test } from "@playwright/test";
import { BODY_FIELD, bodyField, goToSection, newNote, openApp, readWorkspace, scriptDialogs, uniqueTitle, waitForWorkspace } from "./helpers";

/**
 * A note that references a picture leaves with the picture.
 *
 * The export writes the file under attachments/ and points the note's reference at that path, which is the form
 * the importer reads back. So the claim is checkable in the downloaded bytes: the archive holds the file and the
 * note names it, instead of leaving behind a reference to an id that means nothing outside this app.
 */
test("a note's picture leaves with it, and the note points at the file", async ({ page }) => {
  scriptDialogs(page);
  await openApp(page);
  const title = uniqueTitle("With a picture");
  await newNote(page, title, `# ${title}\n\n`);

  // Attach a real (tiny) PNG through the editor's paste path, which is the flow a person uses.
  const body = bodyField(page);
  await body.click();
  await page.evaluate((selector) => {
    const transfer = new DataTransfer();
    transfer.items.add(new File([new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10])], "sunset.png", { type: "image/png" }));
    document.querySelector(selector)!.dispatchEvent(new ClipboardEvent("paste", { clipboardData: transfer, bubbles: true, cancelable: true }));
  }, BODY_FIELD);
  await waitForWorkspace(
    page,
    (workspace) => workspace.notes.some((note) => note.title === title && /attach:[A-Za-z0-9_-]+/.test(note.content)),
    "the picture attached to the note",
  );

  await goToSection(page, "Settings");
  const download = await Promise.all([page.waitForEvent("download"), page.getByTestId("export-vault").click()]).then(([d]) => d);
  const path = await download.path();
  const { readFileSync } = await import("node:fs");
  const bytes = readFileSync(path!);
  const asText = bytes.toString("latin1");

  expect(asText, "the picture is a file in the archive").toContain("attachments/sunset.png");
  // The note's own reference was rewritten to that path, so the archive stands on its own.
  expect(asText).toMatch(/!\[[^\]]*\]\(attachments\/sunset\.png\)/);
  // And the stored note is untouched: exporting is a read.
  const stored = (await readWorkspace(page)).notes.find((n) => n.title === title);
  expect(stored?.content).toMatch(/attach:[A-Za-z0-9_-]+/);
});
