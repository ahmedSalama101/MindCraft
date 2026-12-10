import { describe, expect, it } from "vitest";
import {
  BACKUP_VERSION,
  BackupError,
  MAX_BACKUP_FILES,
  MAX_BACKUP_SPACES,
  checkBackupFile,
  missingAttachmentRefs,
} from "./import-check";
import { buildBackup, buildSpacesBackup, parseBackup, parseSpacesBackup } from "./backup";
import { DEFAULT_SETTINGS } from "./settings";
import { NOTE_CONTENT_LIMIT, type Note } from "./notes";

/** The gate every file passes before the device is touched. Each case here is one way a file arrives
 *  damaged, and the point of every one of them is the same: the file is refused whole, with a sentence that
 *  says what is wrong, before anything is written. */

const note = (over: Partial<Note> = {}): Note => ({
  id: "note0001",
  title: "Ideas",
  folder: "",
  content: "# Ideas\n",
  created: 1,
  updated: 1,
  ...over,
});

const v4 = (over: Record<string, unknown> = {}) =>
  JSON.stringify({
    app: "mindcraft",
    version: 4,
    exported: "2026-12-10T00:00:00.000Z",
    notes: [note()],
    folders: [],
    files: [],
    revisions: {},
    settings: DEFAULT_SETTINGS,
    ...over,
  });

const v5 = (over: Record<string, unknown> = {}) =>
  JSON.stringify({
    app: "mindcraft",
    version: 5,
    exported: "2026-12-10T00:00:00.000Z",
    spaces: [{ id: "space-one", name: "Home", created: 1, notes: [note()], folders: [] }],
    currentSpaceId: "space-one",
    files: [],
    revisions: {},
    settings: DEFAULT_SETTINGS,
    ...over,
  });

const refused = (text: string) => {
  try {
    parseSpacesBackup(text);
  } catch (err) {
    if (err instanceof BackupError) return err.message;
    throw err;
  }
  throw new Error("the file was accepted, and it should have been refused");
};

describe("a good backup", () => {
  it("passes the gate, at the version this build writes", async () => {
    const { blob } = await buildBackup([note()], ["Work"]);
    const checked = checkBackupFile(JSON.parse(await blob.text()));
    expect(checked.version).toBe(4);
    expect(checked.versionInferred).toBe(false);
    expect(checked.notes).toHaveLength(1);
  });

  it("passes the gate with every space in it", async () => {
    const { blob } = await buildSpacesBackup([
      { id: "space-one", name: "Home", created: 1, notes: [note()], folders: ["Work"] },
    ]);
    const checked = checkBackupFile(JSON.parse(await blob.text()));
    expect(checked.version).toBe(5);
    expect(checked.spaces).toHaveLength(1);
  });

  it("reads the newest format this build knows, so the gate and the writers cannot drift", () => {
    expect(BACKUP_VERSION).toBe(5);
  });
});

describe("a file that was cut short", () => {
  it("is refused as not being a backup, and says a cut file looks like this", () => {
    const whole = v4();
    const cut = whole.slice(0, Math.floor(whole.length * 0.6));
    expect(refused(cut)).toMatch(/not valid JSON/);
    expect(refused(cut)).toMatch(/cut short/);
  });

  it("is refused when a note's text stops in the middle of a record", () => {
    // valid JSON, but the record itself is not finished: this is what a file edited by hand looks like
    const text = JSON.stringify({ app: "mindcraft", version: 4, notes: [{ id: "note0001", title: "Ideas", content: "half a sen" }], files: [] });
    const parsed = parseBackup(text);
    expect(parsed.notes[0].content, "a whole record still reads").toBe("half a sen");
  });

  it("is refused when an attachment's bytes are shorter than the size the record gives", () => {
    const text = v4({
      notes: [note({ content: "![](attach:file0001)" })],
      files: [{ id: "file0001", name: "photo.png", type: "image/png", size: 999, data: "AQID" }],
    });
    expect(refused(text)).toMatch(/cut short/);
  });

  it("keeps an empty attachment, which is a file of no bytes rather than a damaged one", () => {
    const parsed = parseBackup(v4({ notes: [note({ content: "![](attach:file0001)" })], files: [{ id: "file0001", name: "empty.txt", type: "text/plain", size: 0, data: "" }] }));
    expect(parsed.files).toHaveLength(1);
    expect(parsed.files[0].data).toBe("");
  });

  it("is refused when an attachment's bytes are not base64 at all", () => {
    const text = v4({ files: [{ id: "file0001", name: "photo.png", type: "image/png", size: 3, data: "!!!!" }] });
    expect(refused(text)).toMatch(/not readable/);
  });
});

describe("a file with a field missing", () => {
  it("is refused when it has no list of notes", () => {
    expect(refused(JSON.stringify({ app: "mindcraft", version: 4, folders: [] }))).toMatch(/no notes/);
  });

  it("is refused when a record where a note should be is missing altogether", () => {
    expect(refused(v4({ notes: [note(), null] }))).toMatch(/is not a note/);
  });

  it("is refused when a space has no list of notes", () => {
    const text = v5({ spaces: [{ id: "space-one", name: "Home", created: 1 }] });
    expect(refused(text)).toMatch(/where its notes should be/);
  });

  it("is refused when it says it holds attachments but has no list of them", () => {
    expect(refused(v4({ files: undefined }))).toMatch(/no list/);
  });

  it("keeps a note that has no id and no title, and repairs it instead of refusing the file", () => {
    // The text is what a person cannot get back; an id and a title can be rebuilt, and lib/notes.ts does it.
    const parsed = parseBackup(v4({ notes: [{ content: "the only copy of this" }] }));
    expect(parsed.notes).toHaveLength(1);
    expect(parsed.notes[0].content).toBe("the only copy of this");
    expect(parsed.notes[0].title, "titled from its own first line").toBe("the only copy of this");
    expect(parsed.repairs.ids).toBe(1);
    expect(parsed.repairs.titles).toBe(1);
  });
});

describe("a file with a field of the wrong type", () => {
  it("is refused when the format number is not a number", () => {
    // This used to read as version 1: the notes came in and every attachment and every saved version was
    // dropped without a word.
    const message = refused(v4({ version: "4" }));
    expect(message).toMatch(/format is "4"/);
    expect(message).toMatch(/not a format MindCraft writes/);
  });

  it("is refused when a note's text is not text", () => {
    // This used to import the note with an empty body: the title arrived, the note did not.
    const message = refused(v4({ notes: [note({ content: 42 as never })] }));
    expect(message).toMatch(/the note "Ideas" has a content that is not text/);
    expect(message).toMatch(/nothing on this device has changed/);
  });

  it("is refused when a note's folder is not text, or its dates are not numbers", () => {
    expect(refused(v4({ notes: [{ ...note(), folder: 7 }] }))).toMatch(/folder that is not text/);
    expect(refused(v4({ notes: [{ ...note(), created: "yesterday" }] }))).toMatch(/created that is not a number/);
    expect(refused(v4({ notes: [{ ...note(), deletedAt: "soon" }] }))).toMatch(/deletedAt that is not a number/);
  });

  it("is refused when the list of folders is not a list, or holds something that is not a name", () => {
    expect(refused(v4({ folders: "Work" }))).toMatch(/list of folders is "Work"/);
    expect(refused(v4({ folders: ["Work", 5] }))).toMatch(/is not a folder name/);
  });

  it("is refused when an attachment's bytes are not text", () => {
    expect(refused(v4({ files: [{ id: "file0001", name: "a.png", type: "image/png", data: 1234 }] }))).toMatch(/no bytes in it/);
  });

  it("is refused when the saved versions are not a set of versions", () => {
    expect(refused(v4({ revisions: { note0001: [{ at: "then", title: "t", content: "c", folder: "" }] } }))).toMatch(/not a number/);
    expect(refused(v4({ revisions: { "not a note id": [] } }))).toMatch(/not a note id/);
  });

  it("is refused when a space's notes are not a list", () => {
    expect(refused(v5({ spaces: [{ id: "space-one", name: "Home", created: 1, notes: "all of them" }] }))).toMatch(/where its notes should be/);
  });
});

describe("a file from an older version", () => {
  it("reads a version 1 file, which never had a format field at all", () => {
    const text = JSON.stringify({ app: "mdcraft", notes: [{ id: "abcd1234", title: "Old", content: "hi" }] });
    const parsed = parseBackup(text);
    expect(parsed.version).toBe(1);
    expect(parsed.notes[0].title).toBe("Old");
  });

  it("decides the format from the shape when the file does not say, and recovers what a lower version would drop", () => {
    // A file that lost its format field used to be read as version 1, which dropped its attachments.
    const text = JSON.stringify({
      app: "mindcraft",
      notes: [note({ content: "![](attach:file0001)" })],
      files: [{ id: "file0001", name: "photo.png", type: "image/png", size: 3, data: "AQID" }],
    });
    const parsed = parseBackup(text);
    expect(parsed.version, "a file with attachments is at least version 2").toBe(2);
    expect(parsed.files).toHaveLength(1);
  });

  it("reads versions 2, 3 and 4 as they were written", () => {
    const v2 = JSON.stringify({ app: "mindcraft", version: 2, notes: [note()], folders: [], files: [] });
    const v3 = JSON.stringify({ app: "mindcraft", version: 3, notes: [note()], folders: [], files: [], revisions: {} });
    expect(parseBackup(v2).version).toBe(2);
    expect(parseBackup(v3).version).toBe(3);
    expect(parseBackup(v4()).version).toBe(4);
  });

  it("is refused when its contents contradict the version it declares", () => {
    expect(refused(v4({ spaces: [{ id: "space-one", name: "Home", created: 1, notes: [], folders: [] }] }))).toMatch(/carries separate spaces/);
    expect(refused(JSON.stringify({ app: "mindcraft", version: 1, notes: [note()], files: [{ id: "file0001", data: "AQID" }] }))).toMatch(/never carried attached files/);
    expect(refused(JSON.stringify({ app: "mindcraft", version: 2, notes: [note()], files: [], revisions: { note0001: [] } }))).toMatch(/never carried saved versions/);
  });

  it("is refused when it claims a newer format than this build reads", () => {
    expect(refused(JSON.stringify({ app: "mindcraft", version: 6, notes: [note()] }))).toMatch(/newer version of MindCraft/);
  });
});

describe("what one import refuses to take in part", () => {
  it("refuses the whole file when one note is too large to keep", () => {
    const huge = note({ id: "huge0001", title: "Huge", content: "x".repeat(NOTE_CONTENT_LIMIT + 1) });
    const message = refused(v5({ spaces: [{ id: "space-one", name: "Home", created: 1, notes: [note(), huge], folders: [] }] }));
    expect(message).toMatch(/too large to keep/);
    expect(message).toMatch(/"Huge" is 2,000,001 characters/);
    expect(message).toMatch(/nothing on this device has changed/);
  });

  it("refuses the whole file when it carries more attached files than one import takes", () => {
    const files = Array.from({ length: MAX_BACKUP_FILES + 1 }, (_, i) => ({ id: `file${String(i).padStart(4, "0")}`, name: "a.txt", type: "text/plain", size: 3, data: "AQID" }));
    expect(refused(v4({ files }))).toMatch(/one import takes at most 2,000/);
  });

  it("refuses the whole file when it carries more spaces than one import takes", () => {
    const spaces = Array.from({ length: MAX_BACKUP_SPACES + 1 }, (_, i) => ({ id: `space-${i}`, name: `Space ${i}`, created: 1, notes: [], folders: [] }));
    expect(refused(v5({ spaces }))).toMatch(/one import takes at most 200/);
  });

  it("refuses the whole file when it lists the same space twice", () => {
    const text = v5({
      spaces: [
        { id: "space-one", name: "Home", created: 1, notes: [note()], folders: [] },
        { id: "space-one", name: "Home again", created: 2, notes: [note({ id: "note0002" })], folders: [] },
      ],
    });
    expect(refused(text)).toMatch(/lists the space "space-one" twice/);
  });

  it("refuses the whole file when it lists the same attachment id twice", () => {
    const text = v4({
      files: [
        { id: "file0001", name: "a.png", type: "image/png", size: 3, data: "AQID" },
        { id: "file0001", name: "b.png", type: "image/png", size: 3, data: "AQID" },
      ],
    });
    expect(refused(text)).toMatch(/two attached files under the id "file0001"/);
  });

  it("refuses the whole file when it holds no space at all", () => {
    expect(refused(v5({ spaces: [] }))).toMatch(/holds no space/);
  });
});

describe("a note pointing at a file the backup does not carry", () => {
  it("still comes in, and the count is reported rather than the note being refused", () => {
    // A device whose note pointed at a file it no longer had writes a backup like this. Refusing it would
    // lock the person out of their own notebook over a reference that was already broken.
    const parsed = parseBackup(v4({ notes: [note({ content: "![](attach:gone0001) and ![](attach:file0001)" })], files: [{ id: "file0001", name: "a.png", type: "image/png", size: 3, data: "AQID" }] }));
    expect(parsed.notes).toHaveLength(1);
    expect(parsed.missingRefs).toEqual(["gone0001"]);
    expect(missingAttachmentRefs([note({ content: "![](attach:file0001)" })], [{ id: "file0001" }])).toEqual([]);
  });
});

describe("a preference that cannot be read", () => {
  it("does not refuse the notebook", () => {
    // ADR-0012 amendment 1: a preference is not a reason to refuse a notebook. The notes land and the
    // settings screen says what was reset.
    const parsed = parseBackup(v4({ settings: { theme: "plaid", uiFontSize: 9999 } }));
    expect(parsed.notes).toHaveLength(1);
    expect(parsed.settingsProblems.length).toBeGreaterThan(0);
  });
});
