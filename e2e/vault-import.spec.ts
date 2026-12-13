import { expect, test } from "@playwright/test";
import { resolve } from "node:path";
import { evidence, goToSection, openApp, readWorkspace, scriptDialogs, waitForWorkspace } from "./helpers";

/**
 * A real Obsidian vault, imported on a phone.
 *
 * The fixture (scripts/make-vault-fixture.mjs) is shaped like Ahmed's own notebook: Arabic folders and note
 * names, nested folders, frontmatter, links that resolve and some that do not, pictures referenced both as
 * `![[name.png]]` and as `![](path)`, a canvas file, plugin and trash folders, two notes with the same name,
 * one note past the note limit and one file past the attachment limit. Every number the result sheet shows is
 * one of those.
 */
const VAULT = resolve("e2e/fixtures/vault.zip");

test.use({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, hasTouch: true, isMobile: true });

/** What the device says about its storage.
 *
 *  A browser started by the test runner has a small temporary profile, so its own answer is "about 100 MB
 *  free", which is not a phone. This supplies a real phone's shape instead: a 64 GB quota with 24 GB free.
 *  The app reads the same API it reads on a device; only the device's answer is stood in for. */
const fakeDevice = async (page: Parameters<typeof goToSection>[0], quota = 64 * 1024 * 1024 * 1024, usage = 40 * 1024 * 1024 * 1024) => {
  await page.addInitScript(([q, u]) => {
    Object.defineProperty(navigator, "storage", {
      configurable: true,
      value: { estimate: async () => ({ quota: q, usage: u }) },
    });
  }, [quota, usage]);
};

const openVaultSheet = async (page: Parameters<typeof goToSection>[0]) => {
  await goToSection(page, "More");
  await page.getByTestId("import-vault").click();
  await expect(page.getByTestId("vault-sheet")).toBeVisible();
};

const importVault = async (page: Parameters<typeof goToSection>[0]) => {
  const chooser = page.waitForEvent("filechooser");
  await page.getByTestId("vault-choose-zip").click();
  await (await chooser).setFiles(VAULT);
  const result = page.getByTestId("vault-result");
  await expect(result).toBeVisible({ timeout: 90_000 });
  return result;
};

test.describe("importing an Obsidian vault", () => {
  test("brings the notes, the folders and the pictures in, and says what it left behind", async ({ page }) => {
    await fakeDevice(page);
    scriptDialogs(page);
    await openApp(page);
    await waitForWorkspace(page, (w) => w.notes.length > 0, "the first-run notes");
    const before = await readWorkspace(page);
    await openVaultSheet(page);
    const result = await importVault(page);

    // 143 markdown files, one of them past the note limit; 4 pictures and 2 media files that fit inside the
    // device's own budget; 1 canvas; 3 files in hidden folders; 1 clashing name.
    await expect(result.getByText("142 notes imported.")).toBeVisible();
    const rows = await result.innerText();
    expect(rows, "the result sheet states every number").toMatch(/Notes\s+142/);
    expect(rows).toMatch(/Folders\s+7/);
    expect(rows).toMatch(/Files \(pictures and attachments\)\s+6/);
    // The budget is the device's own, and the sheet says which path it came from.
    expect(rows).toMatch(/Space on this device\s+24(\.0)? GB free/);
    expect(rows).toMatch(/Canvas files skipped\s+1/);
    expect(rows).toMatch(/renamed to avoid a clash\s+1/);
    expect(rows).toMatch(/Notes not imported\s+1/);

    // Every note carries one link that goes nowhere, so the sheet counts exactly one name.
    expect(rows).toMatch(/Links to notes that\s+are not here\s+1/);

    // On the device, not just on the screen: Arabic folders as written, the clash suffixed, and the
    // notes that pointed at a picture now pointing at a stored file.
    const workspace = await readWorkspace(page);
    // The notebook's own first-run notes were here before the import, and the import adds the vault's 142.
    expect(workspace.notes).toHaveLength(before.notes.length + 142);
    expect(workspace.folders).toEqual(expect.arrayContaining(["ملاحظات/يوميات", "ملاحظات/أفكار", "Projects/Archive"]));
    expect(workspace.notes.some((n) => n.title === "Roadmap")).toBe(true);
    expect(workspace.notes.some((n) => n.title === "Roadmap 2"), "the second Roadmap was suffixed, not written over").toBe(true);
    const withPicture = workspace.notes.find((n) => n.content.includes("attach:"));
    expect(withPicture, "a picture reference was rewritten to the stored file").toBeTruthy();
    expect(withPicture!.content).not.toContain("![[diagram.png]]");

    await page.getByRole("button", { name: "Done", exact: true }).click();
    await goToSection(page, "Notes");
  });

  test("a picture in an imported note is drawn as a picture", async ({ page }) => {
    await fakeDevice(page);
    scriptDialogs(page);
    await openApp(page);
    await waitForWorkspace(page, (w) => w.notes.length > 0, "the first-run notes");
    await openVaultSheet(page);
    await importVault(page);
    await page.getByRole("button", { name: "Done", exact: true }).click();
    await goToSection(page, "Notes");

    // "فكرة 1" carries `![[diagram.png]]`. It is opened through the palette, which searches every note, so the
    // test does not depend on which folders happen to be expanded.
    await page.keyboard.press("Control+k");
    await page.getByLabel("Search notes or run a command").fill("فكرة 1");
    await page.keyboard.press("Enter");
    // Read mode is where the note is drawn: an image is a picture there, and a chip in the editor.
    await page.getByRole("button", { name: "Read", exact: true }).click();
    const img = page.locator("img.attach-img").first();
    await expect(img).toBeVisible({ timeout: 15_000 });
    const drawn = await img.evaluate((el) => (el as HTMLImageElement).naturalWidth);
    expect(drawn, "the picture has real pixels, not a broken image").toBeGreaterThan(0);
  });

  test("the whole import comes back out in one undo", async ({ page }) => {
    scriptDialogs(page);
    await openApp(page);
    await waitForWorkspace(page, (w) => w.notes.length > 0, "the first-run notes");
    const before = await readWorkspace(page);
    await openVaultSheet(page);
    await importVault(page);
    await page.getByTestId("vault-undo").click();
    await expect
      .poll(async () => (await readWorkspace(page)).notes.length, { timeout: 20_000, message: "every imported note is gone again" })
      .toBe(before.notes.length);
    const after = await readWorkspace(page);
    expect(after.notes.map((n) => n.title).sort()).toEqual(before.notes.map((n) => n.title).sort());
    expect(after.folders).toEqual(before.folders);
  });

  test("when the device has no room, the notes still come in and every file that did not fit is named", async ({ page }) => {
    // A phone with almost nothing left. The browser's own answer is replaced with a real-shaped one: 300 MB
    // of quota, 200 MB used, so 100 MB free and 200 MB of headroom means no room for files at all.
    await fakeDevice(page, 300 * 1024 * 1024, 200 * 1024 * 1024);
    scriptDialogs(page);
    await openApp(page);
    await waitForWorkspace(page, (w) => w.notes.length > 0, "the first-run notes");
    const before = await readWorkspace(page);
    await openVaultSheet(page);
    const result = await importVault(page);
    const rows = await result.innerText();
    expect(rows).toMatch(/Space on this device\s+100 MB free/);
    expect(rows).toMatch(/Files \(pictures and attachments\)\s+0/);
    expect(rows).toMatch(/Files not stored\s+6/);
    // The picture the vault brought is named with its own size, and so is the room that was left.
    expect(rows).toMatch(/diagram\.png \(needs 6 KB, and 0 KB of room was left for files\)|diagram\.png \(needs \d+ KB, and 0 KB/);
    // The notes are in regardless, so the notebook is usable and nothing was half written.
    const after = await readWorkspace(page);
    expect(after.notes.length).toBe(before.notes.length + 142);
  });

  test("a file that is not a zip is refused in words, not with a spinner", async ({ page }, testInfo) => {
    scriptDialogs(page);
    await openApp(page);
    await openVaultSheet(page);
    const notZip = testInfo.outputPath("notes.md");
    await import("node:fs/promises").then((fs) => fs.writeFile(notZip, `# not a vault\n${"x".repeat(200)}\n`, "utf8"));
    const chooser = page.waitForEvent("filechooser");
    await page.getByTestId("vault-choose-zip").click();
    await (await chooser).setFiles(notZip);
    const error = page.getByTestId("vault-error");
    await expect(error).toBeVisible({ timeout: 20_000 });
    await expect(error).toContainText(/not a zip|too small to be a zip/);
  });
});

/** The three screens he will judge, at a phone's size. Run with VAULT_SHOTS=1. */
test.describe("screenshots for review", () => {
  test.skip(!process.env.VAULT_SHOTS, "screenshots are taken on demand");
  test("entry point, progress and result", async ({ page }) => {
    await fakeDevice(page);
    scriptDialogs(page);
    await openApp(page);
    await goToSection(page, "More");
    // The entry point, scrolled so the Backup block is the thing in the frame.
    await page.getByTestId("import-vault").scrollIntoViewIfNeeded();
    await page.waitForTimeout(300);
    await page.screenshot({ path: evidence("vault-1-entry.png") });

    await page.getByTestId("import-vault").click();
    await expect(page.getByTestId("vault-sheet")).toBeVisible();
    await page.waitForTimeout(200);
    await page.screenshot({ path: evidence("vault-2-sheet.png") });

    // Slowed down so the progress frame is a frame a person would actually see, not a blur.
    const cdp = await page.context().newCDPSession(page);
    await cdp.send("Emulation.setCPUThrottlingRate", { rate: 6 });
    const chooser = page.waitForEvent("filechooser");
    await page.getByTestId("vault-choose-zip").click();
    await (await chooser).setFiles(VAULT);
    await expect(page.getByTestId("vault-progress")).toBeVisible({ timeout: 30_000 });
    await page.screenshot({ path: evidence("vault-3-progress.png") });
    await cdp.send("Emulation.setCPUThrottlingRate", { rate: 1 });

    const result = page.getByTestId("vault-result");
    await expect(result).toBeVisible({ timeout: 120_000 });
    await page.waitForTimeout(200);
    await page.screenshot({ path: evidence("vault-4-result.png") });
    await result.scrollIntoViewIfNeeded();
    await page.screenshot({ path: evidence("vault-5-result-bottom.png") });
  });

  test("what came in: the list with its Arabic folders, and a note with its picture", async ({ page }) => {
    await fakeDevice(page);
    scriptDialogs(page);
    await openApp(page);
    await waitForWorkspace(page, (w) => w.notes.length > 0, "the first-run notes");
    await openVaultSheet(page);
    await importVault(page);
    await page.getByRole("button", { name: "Done", exact: true }).click();
    await goToSection(page, "Notes");
    await page.waitForTimeout(400);
    await page.screenshot({ path: evidence("vault-6-list.png") });

    await page.keyboard.press("Control+k");
    await page.getByLabel("Search notes or run a command").fill("فكرة 1");
    await page.keyboard.press("Enter");
    await page.getByRole("button", { name: "Read", exact: true }).click();
    await page.waitForTimeout(500);
    await page.screenshot({ path: evidence("vault-7-note.png") });
  });
});
