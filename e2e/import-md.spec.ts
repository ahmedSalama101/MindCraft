import { expect, test } from "@playwright/test";
import { writeFile } from "node:fs/promises";
import { goToSection, openApp, readWorkspace, scriptDialogs, uniqueTitle } from "./helpers";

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

    // The message is watched for rather than queried once: it is a toast, and a toast can come and go
    // between two polls. The record is a flag the page sets the moment the words appear.
    await page.evaluate(() => {
      const w = window as unknown as { __cutSeen?: boolean };
      w.__cutSeen = document.body.innerText.includes("cut off");
      new MutationObserver(() => {
        if (document.body.innerText.includes("cut off")) w.__cutSeen = true;
      }).observe(document.body, { subtree: true, childList: true, characterData: true });
    });

    // The claim is about the message and the device, not about a row that a 2 MB note can take a moment to
    // appear in: poll the device, which is the thing the import is actually about.
    await expect
      .poll(
        async () => (await readWorkspace(page)).notes.some((note) => note.title === title),
        { message: "the oversized note committed to the device", timeout: 25_000 },
      )
      .toBe(true);
    await expect
      .poll(async () => page.evaluate(() => (window as unknown as { __cutSeen?: boolean }).__cutSeen), {
        message: "the import must say the end was cut off",
        // A 2 MB note can block the page's main thread for ten seconds or more on a slow machine, so the
        // message can be that late. The claim is that it appears, not that it appears quickly.
        timeout: 25_000,
      })
      .toBe(true);
  });
});
