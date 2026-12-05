import { expect, test } from "@playwright/test";
import {
  exportBackup,
  importBackup,
  newNote,
  noteRow,
  openApp,
  openNote,
  readWorkspace,
  reloadApp,
  scriptDialogs,
  uniqueTitle,
  waitForWorkspace,
} from "./helpers";

/** Export and import, end to end: the file the app writes, read back, and a second device restored
 *  from it. The invariant is that a restore brings the note back and a repeat restore does not
 *  duplicate it. */
test.describe("backup", () => {
  test("export writes one backup file that holds the note and its text", async ({ page }) => {
    scriptDialogs(page);
    await openApp(page);
    const title = uniqueTitle("Exported note");
    const content = `# ${title}\n\nthis text must be in the backup\n`;
    await newNote(page, title, content);

    const { backup } = await exportBackup(page);
    expect(backup.app).toBe("mindcraft");
    // The format grows (PR #23 adds version history to the file); what must hold is that it is a
    // versioned MindCraft backup the app can read back, not one frozen number.
    expect(backup.version).toBeGreaterThanOrEqual(2);
    expect(Array.isArray(backup.notes)).toBe(true);

    const note = backup.notes.find((n) => n.title === title);
    expect(note, "the exported file must contain the note that was just written").toBeTruthy();
    expect(note?.content).toBe(content);
    expect(backup.folders).toContain("Projects");
  });

  test("a backup restores into a clean device, a second import adds no duplicate, and the note survives a reload", async ({
    page,
    browser,
  }) => {
    scriptDialogs(page);
    await openApp(page);
    const title = uniqueTitle("Imported note");
    const content = `# ${title}\n\ncarried over in a backup file\n`;
    await newNote(page, title, content);
    const { path } = await exportBackup(page);

    // A second browser context is a second device: its own IndexedDB, nothing carried over.
    const device = await browser.newContext();
    try {
      const target = await device.newPage();
      const dialogs = scriptDialogs(target);
      await openApp(target);

      // The backup also carries the seeded welcome notes, so the exact count is not the point:
      // what matters is that it imported something and that the note arrived exactly once.
      const firstReport = await importBackup(target, dialogs, path);
      expect(firstReport, "the import must say what it brought in").toMatch(/^Imported [1-9]\d* notes?/);
      await expect(noteRow(target, title)).toBeVisible();
      await waitForWorkspace(
        target,
        (workspace) => workspace.notes.filter((n) => n.title === title).length === 1,
        `exactly one note titled "${title}" after the import`,
      );

      // The same file, again. A restore that duplicates on a second tap is the classic import defect.
      const secondReport = await importBackup(target, dialogs, path);
      expect(secondReport, "a repeat import must add nothing").toContain("Imported 0 notes");
      await expect(noteRow(target, title)).toHaveCount(1);
      const afterSecond = await readWorkspace(target);
      expect(afterSecond.notes.filter((n) => n.title === title)).toHaveLength(1);

      await reloadApp(target);
      await expect(noteRow(target, title)).toBeVisible();
      const body = await openNote(target, title);
      await expect(body).toHaveValue(content);
    } finally {
      await device.close();
    }
  });
});
