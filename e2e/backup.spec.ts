import { expect, test } from "@playwright/test";
import { writeFile } from "node:fs/promises";
import { attachFile, exportBackup, importBackup, newNote, noteRow, openApp, openNote, expectBodyWords, readStoredFiles, readWorkspace, reloadApp, scriptDialogs, uniqueTitle, waitForWorkspace, setMode } from "./helpers";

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
      await expectBodyWords(target, content);
    } finally {
      await device.close();
    }
  });

  test("an attached file travels through export and import with its bytes intact", async ({ page, browser }) => {
    scriptDialogs(page);
    await openApp(page);
    const title = uniqueTitle("Attachment note");
    await newNote(page, title, `# ${title}\n\nwith a file attached\n`);

    const text = "attachment bytes 1234\n";
    const bytes = Buffer.from(text, "utf8");
    const base64 = bytes.toString("base64");
    const id = await attachFile(page, { name: "evidence.txt", mimeType: "text/plain", buffer: bytes });

    await waitForWorkspace(
      page,
      (workspace) => workspace.notes.some((n) => n.title === title && n.content.includes(`attach:${id}`)),
      "the note referencing the file it was given",
    );
    const stored = await readStoredFiles(page);
    expect(stored).toHaveLength(1);
    expect(stored[0]).toMatchObject({ id, name: "evidence.txt", type: "text/plain", size: bytes.length });
    expect(stored[0].bytes, "the bytes on the device must be the bytes that were attached").toBe(base64);

    const { path, backup } = await exportBackup(page);
    expect(backup.files, "the backup must carry the attachment").toHaveLength(1);
    expect(backup.files[0]).toMatchObject({ id, name: "evidence.txt", type: "text/plain" });
    expect(backup.files[0].data, "the backup must carry the exact bytes").toBe(base64);

    const device = await browser.newContext();
    try {
      const target = await device.newPage();
      const dialogs = scriptDialogs(target);
      await openApp(target);
      await importBackup(target, dialogs, path);

      await waitForWorkspace(
        target,
        (workspace) => workspace.notes.some((n) => n.content.includes(`attach:${id}`)),
        "the restored note still pointing at its attachment",
      );
      const restored = await readStoredFiles(target);
      expect(restored, "the file must come back under the id the note references").toHaveLength(1);
      expect(restored[0]).toMatchObject({ id, name: "evidence.txt", type: "text/plain", size: bytes.length });
      expect(restored[0].bytes, "the restored bytes must be identical").toBe(base64);

      // Bytes live in their own database; a reload proves they were written there and not only held
      // in memory by the import that just ran.
      await reloadApp(target);
      const afterReload = await readStoredFiles(target);
      expect(afterReload[0]?.bytes, "the attachment must survive a reload").toBe(base64);

      const body = await openNote(target, title);
      // The restored note points at the file by id (the workspace check above proves the marker is in the
      // note). What the editor shows for that marker is the file's name, so that is what the body carries.
      await expectBodyWords(target, "evidence.txt");
      await setMode(target, "read");
      await expect(target.getByRole("link", { name: "evidence.txt" })).toBeVisible();
      await expect(target.getByText(/missing file/)).toHaveCount(0);
    } finally {
      await device.close();
    }
  });

  test("the import report matches what actually landed on the device", async ({ page }, testInfo) => {
    const dialogs = scriptDialogs(page);
    await openApp(page);
    // The seed is written on a 250ms debounce; take the "before" snapshot only once it is committed,
    // or the seeded notes would look like notes the import added.
    await waitForWorkspace(page, (workspace) => workspace.notes.length > 0, "the seeded notes committed to the device");
    const before = await readWorkspace(page);

    const fixture = {
      app: "mindcraft",
      version: 2,
      exported: new Date().toISOString(),
      folders: ["Work"],
      files: [],
      notes: [
        { id: "reportnote01", title: "Report note one", folder: "", content: "# Report note one\n\nfirst\n", created: 1, updated: 1 },
        { id: "reportnote02", title: "Report note two", folder: "Work", content: "# Report note two\n\nsecond\n", created: 2, updated: 2 },
        { id: "reportnote03", title: "Report note three", folder: "", content: "# Report note three\n\nthird\n", created: 3, updated: 3 },
        {
          id: "reportnote01",
          title: "Report note one again",
          folder: "",
          content: "# a second record under an id the file already used\n",
          created: 4,
          updated: 4,
        },
        { id: "not a valid id", title: "Bad id note", folder: "", content: "# bad\n", created: 5, updated: 5 },
        { id: "reportnote04", title: "", folder: "", content: "# no title\n", created: 6, updated: 6 },
      ],
    };
    const fixturePath = testInfo.outputPath("import-report-fixture.json");
    await writeFile(fixturePath, JSON.stringify(fixture));

    const report = await importBackup(page, dialogs, fixturePath);
    const claimed = Number(/Imported (\d+) notes?/.exec(report)?.[1] ?? -1);
    expect(claimed, `the report must say how many notes it imported: ${report}`).toBeGreaterThanOrEqual(0);

    // The app reports the import from inside the same handler that updates its state; its write to
    // the device lands on a 250ms debounce. Give that debounce twice its length, then compare the
    // report against what the device actually holds, which is the claim under test.
    await page.waitForTimeout(1000);
    const after = await readWorkspace(page);
    const known = new Set(before.notes.map((n) => n.id));
    const added = after.notes.filter((n) => !known.has(n.id));
    expect(added.length, `the report said ${claimed} note(s) imported; the device gained ${added.length}`).toBe(claimed);

    const described = fixture.notes.map((n) => n.content);
    for (const note of added) {
      expect(described, `the device gained "${note.title}", which the file did not describe`).toContain(note.content);
    }
    // A record with no usable id or no title keeps its text: it is repaired, not dropped, and the report
    // says so. The unusable id itself must not be the one it lands under.
    const repaired = after.notes.find((n) => n.title === "Bad id note");
    expect(repaired, "a note with no usable id keeps its text under a fresh id").toBeTruthy();
    expect(repaired?.id, "the id the file carried is not usable and must not be reused").not.toBe("not a valid id");
    expect(after.notes.some((n) => n.content === "# no title\n"), "a note with no title keeps its text").toBe(true);
    expect(report, `the report must say what it repaired: ${report}`).toMatch(/with no usable id/);
    expect(report).toMatch(/with no title/);
    expect(report).toMatch(/repaired so the notes could come in/);
    const ids = after.notes.map((n) => n.id);
    expect(new Set(ids).size, "one id must not exist twice").toBe(ids.length);
  });

  test("a restored backup leaves no two notes with the same title (known defect, expected to fail)", async ({ page, browser }) => {
    // KNOWN DEFECT, on main and on PR #23 (72086ee): a backup restored onto a fresh install carries
    // the sender's three seeded welcome notes with their own ids, so "Welcome to MindCraft", "Ideas"
    // and "Reading list" end up twice and [[wiki links]] resolve to whichever comes first. The fix
    // direction is deterministic ids for the seeded notes, so the same seed collides on id and the
    // existing tie-break dedupes it.
    //
    // Remove this marker when that fix lands. test.fail() turns this into a red run the moment the
    // behaviour is fixed, which is the reminder to take the marker out.
    test.fail(true, "known defect: a restore duplicates the seeded welcome notes");

    scriptDialogs(page);
    await openApp(page);
    const title = uniqueTitle("Seeded duplicate check");
    await newNote(page, title, `# ${title}\n\nsomething to export\n`);
    const { path } = await exportBackup(page);

    const device = await browser.newContext();
    try {
      const target = await device.newPage();
      const dialogs = scriptDialogs(target);
      await openApp(target);
      await importBackup(target, dialogs, path);
      await waitForWorkspace(target, (workspace) => workspace.notes.some((n) => n.title === title), "the imported note on the second device");

      const workspace = await readWorkspace(target);
      const counts = new Map<string, number>();
      for (const note of workspace.notes) counts.set(note.title, (counts.get(note.title) ?? 0) + 1);
      const duplicated = [...counts].filter(([, count]) => count > 1).map(([t, count]) => `${t} x${count}`);
      expect(duplicated, "two notes with one title make every [[link]] to that title ambiguous").toEqual([]);
    } finally {
      await device.close();
    }
  });

  test("an imported file that clashes with a local id leaves the imported note pointing at the copy that came in", async ({
    page,
  }, testInfo) => {
    // The device already holds a file under the id the backup uses. Both copies are kept (the local bytes
    // are never overwritten), and the incoming bytes land under a fresh id. The note that came in with
    // that file must follow the copy that came in with it: before this fix it kept `attach:<old>`, which
    // is the local file, so the note opened somebody else's bytes.
    const dialogs = scriptDialogs(page);
    await openApp(page);
    const title = uniqueTitle("Local file note");
    await newNote(page, title, `# ${title}\n\nlocal\n`);
    const localText = "local bytes\n";
    const localBytes = Buffer.from(localText, "utf8");
    const localId = await attachFile(page, { name: "local.txt", mimeType: "text/plain", buffer: localBytes });

    const incomingText = "incoming bytes\n";
    const incomingBytes = Buffer.from(incomingText, "utf8");
    const fixture = {
      app: "mindcraft",
      version: 3,
      exported: new Date().toISOString(),
      notes: [
        {
          id: "clashnote01",
          title: "Imported clash",
          folder: "",
          content: `# Imported clash\n\nsee attach:${localId}\n`,
          created: 1,
          updated: 1,
        },
      ],
      folders: [],
      files: [{ id: localId, name: "incoming.txt", type: "text/plain", data: incomingBytes.toString("base64") }],
    };
    const fixturePath = testInfo.outputPath("attachment-clash-fixture.json");
    await writeFile(fixturePath, JSON.stringify(fixture));

    await importBackup(page, dialogs, fixturePath);
    await page.waitForTimeout(1000);

    const files = await readStoredFiles(page);
    expect(files, "both copies must be on the device").toHaveLength(2);
    const local = files.find((f) => f.id === localId);
    expect(local?.bytes, "the local bytes must not be overwritten by an import").toBe(localBytes.toString("base64"));
    const incoming = files.find((f) => f.id !== localId);
    expect(incoming?.bytes, "the incoming bytes must be kept under a fresh id").toBe(incomingBytes.toString("base64"));

    const workspace = await readWorkspace(page);
    const imported = workspace.notes.find((n) => n.title === "Imported clash");
    expect(imported, "the note in the file must be on the device").toBeDefined();
    expect(imported!.content, "the imported note must point at the copy that came in with it").toContain(
      `attach:${incoming!.id}`,
    );
    expect(imported!.content, "it must not still point at the file that was already here").not.toContain(
      `attach:${localId}`,
    );
  });

  test("a backup whose file cannot be read writes no notes, and says which file", async ({ page }, testInfo) => {
    // Policy: an import stops before writing notes if any file a note needs failed. Writing the note
    // anyway leaves it pointing at bytes that are not on the device, and the report said nothing about it.
    const dialogs = scriptDialogs(page);
    await openApp(page);
    // The first run seeds the welcome notes on a 250ms debounce, so the baseline is taken once the device
    // holds them; otherwise the seed itself looks like an import that wrote something.
    await waitForWorkspace(page, (workspace) => workspace.notes.length > 0, "the first-run notes");
    const before = await readWorkspace(page);

    const fixture = {
      app: "mindcraft",
      version: 3,
      exported: new Date().toISOString(),
      notes: [
        { id: "needfile01", title: "Needs a file", folder: "", content: "# Needs a file\n\nsee attach:badfile01\n", created: 1, updated: 1 },
        { id: "plainnote01", title: "No file needed", folder: "", content: "# No file needed\n\nnothing attached\n", created: 2, updated: 2 },
      ],
      folders: [],
      // not base64: reading the bytes throws, which is what a truncated backup looks like
      files: [{ id: "badfile01", name: "damaged.pdf", type: "application/pdf", data: "!!!not base64!!!" }],
    };
    const fixturePath = testInfo.outputPath("broken-file-fixture.json");
    await writeFile(fixturePath, JSON.stringify(fixture));

    const report = await importBackup(page, dialogs, fixturePath);
    await page.waitForTimeout(1000);
    const after = await readWorkspace(page);

    expect(after.notes.map((n) => n.id), "nothing may be written when a referenced file failed").toEqual(
      before.notes.map((n) => n.id),
    );
    expect(report, `the report must name the file that could not be read: ${report}`).toContain("damaged.pdf");
    expect(report).toMatch(/Nothing was imported/i);
  });

  test("the import report is shown only once the notes are on the device", async ({ page }, testInfo) => {
    // The report is a claim about what happened. The autosave is on a 250ms debounce, so on the old code
    // the alert appeared while the notes were still only in memory: a tab closed in that window told the
    // person about notes the device never got. This reads the device immediately after the report, with no
    // grace period, which is the strongest form of the claim.
    const dialogs = scriptDialogs(page);
    await openApp(page);
    await waitForWorkspace(page, (workspace) => workspace.notes.length > 0, "the first-run notes");
    const before = await readWorkspace(page);

    const fixture = {
      app: "mindcraft",
      version: 3,
      exported: new Date().toISOString(),
      notes: [
        { id: "reportfast1", title: "Reported one", folder: "", content: "# Reported one\n\nfirst\n", created: 1, updated: 1 },
        { id: "reportfast2", title: "Reported two", folder: "", content: "# Reported two\n\nsecond\n", created: 2, updated: 2 },
      ],
      folders: [],
      files: [],
    };
    const fixturePath = testInfo.outputPath("report-timing-fixture.json");
    await writeFile(fixturePath, JSON.stringify(fixture));

    const report = await importBackup(page, dialogs, fixturePath);
    const after = await readWorkspace(page);
    const added = after.notes.filter((n) => !before.notes.some((b) => b.id === n.id));
    expect(added.length, `the report must not claim notes the device does not hold yet: ${report}`).toBe(2);
    expect(report).toMatch(/Imported 2 notes/);
  });

  test("an import whose workspace write fails leaves no imported note on the device", async ({ page }, testInfo) => {
    // QA's case on the failure path: the workspace write fails, the alert says nothing was imported, and
    // the note still turns up on the device a moment later because the state had already been applied and
    // the autosave retried. The device is read ~2s later, well past the 250ms debounce.
    await page.addInitScript(() => {
      const original = IDBObjectStore.prototype.put as (...args: unknown[]) => IDBRequest;
      IDBObjectStore.prototype.put = function (this: IDBObjectStore, ...args: unknown[]) {
        const record = args[0] as { key?: string } | undefined;
        const failing = (window as unknown as { __failWorkspaceWrites?: boolean }).__failWorkspaceWrites;
        if (failing && record?.key?.startsWith("workspace")) {
          throw new DOMException("The quota has been exceeded.", "QuotaExceededError");
        }
        return original.apply(this, args);
      } as typeof IDBObjectStore.prototype.put;
    });
    const dialogs = scriptDialogs(page);
    await openApp(page);
    await waitForWorkspace(page, (workspace) => workspace.notes.length > 0, "the first-run notes");
    const before = await readWorkspace(page);

    const title = uniqueTitle("Import that cannot be saved");
    const fixture = {
      app: "mindcraft",
      version: 1,
      exported: new Date(0).toISOString(),
      notes: [{ id: "failingimport1", title, folder: "", content: `# ${title}\n\nfrom a backup\n`, created: 1, updated: 1 }],
      folders: [],
      files: [],
    };
    const fixturePath = testInfo.outputPath("workspace-write-failure.json");
    await writeFile(fixturePath, JSON.stringify(fixture));

    await page.evaluate(() => {
      (window as unknown as { __failWorkspaceWrites?: boolean }).__failWorkspaceWrites = true;
    });
    const report = await importBackup(page, dialogs, fixturePath);
    expect(report).toContain("nothing was imported");

    // Storage recovers, as a full phone does when the person frees space. Nothing the person did after
    // the failed import should be able to put the note on the device: the alert already said it was not.
    await page.evaluate(() => {
      (window as unknown as { __failWorkspaceWrites?: boolean }).__failWorkspaceWrites = false;
    });

    // A debounced autosave would have fired well inside this window.
    await page.waitForTimeout(2000);
    const after = await readWorkspace(page);
    expect(
      after.notes.some((note) => note.title === title),
      "a note the import could not save must not be on the device",
    ).toBe(false);
    expect(after.notes).toHaveLength(before.notes.length);
  });
});
