import { readFileSync } from "node:fs";
import path from "node:path";
import { revisionsForImport } from "./backup";
import { describe, expect, it } from "vitest";
import { BACKUP_VERSION, BackupError, buildBackup, parseBackup } from "./backup";
import { base64ToBlob, blobToBase64, clearFiles, listFiles, putFile, restoreFile, urlFor } from "./attachments";
import type { Note } from "./notes";
import { DEFAULT_SETTINGS } from "./settings";

const mk = (over: Partial<Note> = {}): Note => ({ id: "a1", title: "Ideas", folder: "", content: "", created: 1, updated: 1, ...over });

const NOTES: Note[] = [
  mk({ id: "aaaa1111", title: "Ideas", content: "loose thoughts" }),
  mk({ id: "bbbb2222", title: "ملاحظة بالعربي", folder: "عمل", content: "نص عربي" }),
];

describe("base64 round trip", () => {
  it("gives back the same bytes", async () => {
    const bytes = new Uint8Array([0, 1, 2, 250, 255, 128]);
    const blob = new Blob([bytes], { type: "application/octet-stream" });
    const b64 = await blobToBase64(blob);
    const back = new Uint8Array(await base64ToBlob(b64, "application/octet-stream").arrayBuffer());
    expect(Array.from(back)).toEqual(Array.from(bytes));
  });
});

describe("buildBackup", () => {
  it("writes a current-version file with the notes and folders", async () => {
    const { blob, fileCount, bytes } = await buildBackup(NOTES, ["عمل"]);
    expect(BACKUP_VERSION).toBe(4);
    expect(bytes).toBe(0);

    const parsed = JSON.parse(await blob.text());
    expect(parsed.app).toBe("mindcraft");
    expect(parsed.version).toBe(4);
    expect(parsed.notes).toHaveLength(2);
    expect(parsed.folders).toEqual(["عمل"]);
    expect(Array.isArray(parsed.files)).toBe(true);
    expect(parsed.files).toHaveLength(fileCount);
    expect(parsed.settings, "a backup always carries the preferences").toEqual(DEFAULT_SETTINGS);
  });

  it("records an attachment's name, type and size", async () => {
    // fake-indexeddb hands a stored Blob back as a plain object, so the bytes themselves are checked in
    // the browser (see SECURITY.md); here we prove the record a backup is built from.
    const saved = await putFile(new File([new Uint8Array([9, 8, 7])], "photo.png", { type: "image/png" }));
    expect(saved.name).toBe("photo.png");
    expect(saved.type).toBe("image/png");
    expect(saved.size).toBe(3);
    const listed = await listFiles();
    expect(listed.some((f) => f.id === saved.id)).toBe(true);
  });
});

describe("parseBackup", () => {
  it("reads a version 2 backup and keeps the notes, folders and files", () => {
    const text = JSON.stringify({
      app: "mindcraft",
      version: 2,
      exported: "2026-12-05T00:00:00.000Z",
      notes: NOTES,
      folders: ["عمل"],
      files: [{ id: "file0001", name: "notes.txt", type: "text/plain", data: "AQID" }],
    });
    const parsed = parseBackup(text);

    expect(parsed.version).toBe(2);
    expect(parsed.notes.map((n) => n.title)).toEqual(["Ideas", "ملاحظة بالعربي"]);
    expect(parsed.folders).toEqual(["عمل"]);
    expect(parsed.skippedFiles).toBe(0);
    expect(parsed.files).toHaveLength(1);
    expect(base64ToBlob(parsed.files[0].data, parsed.files[0].type).size).toBe(3);
  });

  it("reads an old version 1 backup that has no files at all", () => {
    const v1 = JSON.stringify({ app: "mindcraft", exported: "2026-01-01T00:00:00.000Z", notes: [{ id: "abcd1234", title: "Old note", content: "hi" }], folders: ["Work"] });
    const parsed = parseBackup(v1);
    expect(parsed.version).toBe(1);
    expect(parsed.notes).toHaveLength(1);
    expect(parsed.files).toEqual([]);
    expect(parsed.folders).toEqual(["Work"]);
  });

  it("accepts the old app name", () => {
    const parsed = parseBackup(JSON.stringify({ app: "mdcraft", notes: [{ id: "abcd1234", title: "Old", content: "x" }] }));
    expect(parsed.notes).toHaveLength(1);
  });

  it("says why a file is not a backup instead of half-importing it", () => {
    expect(() => parseBackup("{not json")).toThrow(BackupError);
    expect(() => parseBackup("{not json")).toThrow(/not valid JSON/);
    expect(() => parseBackup(JSON.stringify({ app: "other", notes: [] }))).toThrow(/not a MindCraft backup/);
    expect(() => parseBackup(JSON.stringify({ app: "mindcraft" }))).toThrow(/no notes/);
    expect(() => parseBackup(JSON.stringify([]))).toThrow(BackupError);
    expect(() => parseBackup("null")).toThrow(BackupError);
  });

  it("drops notes it cannot trust and keeps a repeated id as a named copy", () => {
    // the contract changed on 2026-12-05: an import no longer drops a note because the file lists its id
    // twice, since that loses a note without saying which. It keeps the second one as a marked copy.
    const parsed = parseBackup(JSON.stringify({
      app: "mindcraft",
      notes: [
        { id: "abcd1234", title: "keep" },
        { id: "abcd1234", title: "duplicate" },
        { id: "bad id", title: "bad id" },
        { title: "no id" },
      ],
    }));
    expect(parsed.notes.map((n) => n.title)).toEqual(["keep", "duplicate"]);
    expect(parsed.notes.map((n) => n.id)).toEqual(["abcd1234", "abcd1234"]);
    expect(parsed.keptDuplicates).toEqual([{ title: "duplicate" }]);
    expect(parsed.noteSkips.map((x) => x.reason)).toEqual(["bad id", "bad id"]);
  });

  it("counts a broken file and keeps the good ones", () => {
    const parsed = parseBackup(JSON.stringify({
      app: "mindcraft",
      version: 2,
      notes: [{ id: "abcd1234", title: "keep" }],
      files: [
        { id: "goodfile1", name: "a.txt", type: "text/plain", data: "AAAA" },
        { id: "bad file", name: "b.txt", type: "text/plain", data: "AAAA" },
        { id: "nodatafile", name: "c.txt", type: "text/plain" },
        null,
      ],
    }));
    expect(parsed.files).toHaveLength(1);
    expect(parsed.files[0].name).toBe("a.txt");
    expect(parsed.skippedFiles).toBe(3);
  });

  it("ignores files in a version 1 backup", () => {
    const parsed = parseBackup(JSON.stringify({
      app: "mindcraft",
      notes: [{ id: "abcd1234", title: "keep" }],
      files: [{ id: "goodfile1", data: "AAAA" }],
    }));
    expect(parsed.version).toBe(1);
    expect(parsed.files).toEqual([]);
  });
});

describe("restoring a file from a backup", () => {
  it("puts it back under its original id so attach: references still resolve", async () => {
    const blob = base64ToBlob("AAAA", "text/plain");
    await restoreFile({ id: "restored01", name: "a.txt", type: "text/plain", blob });
    expect(urlFor("restored01")).toMatch(/^blob:/);
  });
});

describe("version history in a backup", () => {
  it("reads revisions out of a version 3 backup", () => {
    const revisions = { abc12345: [{ at: 5, title: "Ideas", content: "# older\n", folder: "" }] };
    const v3 = JSON.stringify({ app: "mindcraft", version: 3, exported: "2026-01-01", notes: [], folders: [], files: [], revisions });
    const parsed = parseBackup(v3);
    expect(parsed.version).toBe(3);
    expect(parsed.revisions).toEqual(revisions);
  });

  it("writes the current version, which carries history", async () => {
    // fake-indexeddb hands stored bytes back as plain objects, so no attachment is in play here
    await clearFiles();
    const notes = [{ id: "abc12345", title: "Ideas", folder: "", content: "# Ideas\n", created: 1, updated: 2 }];
    const revisions = { abc12345: [{ at: 5, title: "Ideas", content: "# older\n", folder: "" }] };
    const { blob } = await buildBackup(notes, ["Work"], revisions);
    const parsed = parseBackup(await blob.text());
    expect(parsed.version).toBe(BACKUP_VERSION);
    expect(parsed.revisions).toEqual(revisions);
  });

  it("still reads a version 2 backup, which has no history", () => {
    const v2 = JSON.stringify({ app: "mindcraft", version: 2, exported: "2026-01-01", notes: [], folders: [], files: [] });
    const parsed = parseBackup(v2);
    expect(parsed.version).toBe(2);
    expect(parsed.revisions).toEqual({});
  });
});

describe("whose history an import may bring in", () => {
  it("keeps history for the notes the file brought in and drops the rest", () => {
    const revisions = {
      abc12345: [{ at: 5, title: "Ideas", content: "# older\n", folder: "" }],
      zzz99999: [{ at: 6, title: "Mine", content: "# mine\n", folder: "" }],
    };
    const own = revisionsForImport(revisions, ["abc12345"]);
    expect(Object.keys(own)).toEqual(["abc12345"]);
    expect(own.abc12345).toEqual(revisions.abc12345);
  });

  it("brings in nothing when the import added no notes", () => {
    const revisions = { abc12345: [{ at: 5, title: "Ideas", content: "# older\n", folder: "" }] };
    expect(revisionsForImport(revisions, [])).toEqual({});
  });
});

describe("what an import reads", () => {
  for (const version of [1, 2, 3] as const) {
    it(`keeps the files of a version ${version} backup`, () => {
      const text = JSON.stringify({
        app: "mindcraft",
        version,
        exported: "2026-12-05T00:00:00.000Z",
        notes: NOTES,
        folders: [],
        files: [{ id: "file0001", name: "notes.txt", type: "text/plain", data: "AQID" }],
        ...(version === 3 ? { revisions: {} } : {}),
      });
      const parsed = parseBackup(text);
      // version 1 never carried files, so a file listed there is not read: that is the documented shape
      expect(parsed.files).toHaveLength(version === 1 ? 0 : 1);
      if (version > 1) expect(parsed.files[0].id).toBe("file0001");
    });
  }

  it("reads the attachments of a version 3 backup, which is what the app writes today", () => {
    const text = JSON.stringify({
      app: "mindcraft",
      version: 3,
      exported: "2026-12-05T00:00:00.000Z",
      notes: NOTES,
      folders: [],
      files: [{ id: "file0001", name: "notes.txt", type: "text/plain", data: "AQID" }],
      revisions: {},
    });
    const parsed = parseBackup(text);
    expect(parsed.files).toHaveLength(1);
    expect(parsed.files[0].id).toBe("file0001");
  });
});

describe("what an import counts", () => {
  it("counts the attachments a backup carries past the per-import limit", () => {
    const files = Array.from({ length: 2001 }, (_, i) => ({ id: `file${String(i).padStart(4, "0")}`, name: "a.txt", type: "text/plain", data: "AQID" }));
    const text = JSON.stringify({ app: "mindcraft", version: 3, exported: "2026-12-05T00:00:00.000Z", notes: NOTES, folders: [], files, revisions: {} });
    const parsed = parseBackup(text);
    expect(parsed.files).toHaveLength(2000);
    expect(parsed.skippedFiles).toBe(1);
  });
});

describe("what an import reports about notes", () => {
  it("says how many notes the file listed and why the rest were not taken", () => {
    const text = JSON.stringify({
      app: "mindcraft",
      version: 3,
      exported: "2026-12-05T00:00:00.000Z",
      notes: [
        { id: "aaaa1111", title: "kept", content: "" },
        { id: "bad id!", title: "x" },
        { id: "bbbb2222", title: "" },
      ],
      folders: [],
      files: [],
      revisions: {},
    });
    const parsed = parseBackup(text);
    expect(parsed.noteCount).toBe(3);
    expect(parsed.notes).toHaveLength(1);
    expect(parsed.noteSkips.map((s) => s.reason)).toEqual(["bad id", "empty title"]);
  });
});

describe("a backup that lists the same note id twice", () => {
  it("keeps both notes as copies and names the second one instead of dropping it", () => {
    const v1 = JSON.stringify({
      app: "mindcraft",
      version: 1,
      notes: [
        { id: "abcd1234", title: "Ideas", content: "first" },
        { id: "abcd1234", title: "Ideas", content: "second" },
      ],
    });
    const parsed = parseBackup(v1);
    expect(parsed.notes).toHaveLength(2);
    expect(parsed.noteSkips).toHaveLength(0);
    // both records survive the parse under the id the file gave them; the import mints the copy's id and
    // title against the device, so a repeat import is recognised instead of adding another copy
    expect(parsed.notes.map((n) => n.id)).toEqual(["abcd1234", "abcd1234"]);
    expect(parsed.notes[1].content).toBe("second");
    expect(parsed.keptDuplicates).toEqual([{ title: "Ideas" }]);
  });
});

describe("a file that claims a note is a copy", () => {
  it("strips the provenance fields, so a real import is not mistaken for a repeat", () => {
    const v1 = JSON.stringify({
      app: "mindcraft",
      version: 1,
      notes: [{
        id: "abcd1234",
        title: "Claiming to be a copy",
        content: "the real text",
        importedFrom: "realnote",
        importedHash: "a".repeat(64),
        importedLength: 13,
      }],
    });
    const parsed = parseBackup(v1);
    expect(parsed.notes).toHaveLength(1);
    expect(parsed.notes[0].importedFrom).toBeUndefined();
    expect(parsed.notes[0].importedHash).toBeUndefined();
    expect(parsed.notes[0].importedLength).toBeUndefined();
  });
});

describe("preferences in a backup", () => {
  const mine = {
    ...DEFAULT_SETTINGS,
    theme: "light" as const,
    accentHue: 42,
    uiFontSize: 17,
    editorFontSize: 21,
    lineWidth: 720,
    mono: "serif" as const,
    hotkeys: { "palette.toggle": "Mod+J", "note.new": "Mod+N" },
    editor: { ...DEFAULT_SETTINGS.editor, spellcheck: true, toolbar: false, findMatchCase: true },
    features: { graphLabels: false, suggestions: false },
  };

  it("round-trips every preference through a version 4 file", async () => {
    const { blob } = await buildBackup(NOTES, ["عمل"], {}, mine);
    const parsed = parseBackup(await blob.text());
    expect(parsed.version).toBe(4);
    expect(parsed.settingsInFile).toBe(true);
    expect(parsed.settingsProblems).toEqual([]);
    expect(parsed.settings.theme).toBe("light");
    expect(parsed.settings.accentHue).toBe(42);
    expect(parsed.settings.uiFontSize).toBe(17);
    expect(parsed.settings.editorFontSize).toBe(21);
    expect(parsed.settings.lineWidth).toBe(720);
    expect(parsed.settings.mono).toBe("serif");
    expect(parsed.settings.hotkeys).toEqual({ "palette.toggle": "Mod+J", "note.new": "Mod+N" });
    expect(parsed.settings.editor.spellcheck).toBe(true);
    expect(parsed.settings.editor.toolbar).toBe(false);
    expect(parsed.settings.editor.findMatchCase).toBe(true);
    expect(parsed.settings.features).toEqual({ graphLabels: false, suggestions: false });
  });

  it("restores a version 1, 2 and 3 file with the defaults for preferences", () => {
    for (const version of [1, 2, 3]) {
      const text = JSON.stringify({ app: "mindcraft", version, exported: "2026-01-01", notes: NOTES, folders: [], files: [], revisions: {} });
      const parsed = parseBackup(text);
      expect(parsed.version, `version ${version} still restores`).toBe(version);
      expect(parsed.settingsInFile).toBe(false);
      expect(parsed.settings).toEqual(DEFAULT_SETTINGS);
      expect(parsed.notes).toHaveLength(2);
    }
  });

  it("still restores the notes when the preferences in the file are unreadable", () => {
    // The asymmetry ADR-0012 amendment 1 asks for: a preference is never a reason to refuse a notebook.
    const text = JSON.stringify({
      app: "mindcraft",
      version: 4,
      exported: "2026-01-01",
      notes: NOTES,
      folders: [],
      files: [],
      revisions: {},
      settings: { theme: "purple", uiFontSize: "huge", accentHue: 9999, unknownKey: true },
    });
    const parsed = parseBackup(text);
    expect(parsed.notes).toHaveLength(2);
    expect(parsed.settings.theme).toBe(DEFAULT_SETTINGS.theme);
    expect(parsed.settings.uiFontSize).toBe(DEFAULT_SETTINGS.uiFontSize);
    expect(parsed.settings.accentHue).toBe(360);
    expect(parsed.settingsProblems.map((p) => p.field)).toEqual(expect.arrayContaining(["theme", "uiFontSize", "accentHue", "unknownKey"]));
  });

  it("refuses a file written by a newer build instead of reading it as version 1", () => {
    const text = JSON.stringify({ app: "mindcraft", version: 5, exported: "2026-01-01", notes: NOTES, folders: [], files: [], revisions: {} });
    expect(() => parseBackup(text)).toThrow(BackupError);
    expect(() => parseBackup(text)).toThrow(/newer version of MindCraft/);
  });
});

describe("the backup fixture the API tests read", () => {
  // One file, both ends. The server's import tests read these same files
  // (services/api/tests/fixtures), so a shape the app writes and the server cannot read fails in one
  // of the two suites rather than in someone's hands.
  const read = (name: string) => readFileSync(path.join(process.cwd(), "services", "api", "tests", "fixtures", name), "utf8");

  it("parses the version 4 file the app exports", () => {
    const parsed = parseBackup(read("backup-v4.json"));
    expect(parsed.version).toBe(4);
    expect(parsed.notes.map((n) => n.title).sort()).toEqual(["Groceries", "Reading list"]);
    expect(parsed.files.map((f) => f.name)).toEqual(["photo.png"]);
    expect(parsed.settings.theme).toBe("light");
    expect(parsed.settingsProblems).toEqual([]);
    expect(parsed.revisions).toBeDefined();
  });

  it("parses the version 3 file, which has history and no preferences", () => {
    const parsed = parseBackup(read("backup-v3.json"));
    expect(parsed.version).toBe(3);
    expect(parsed.settingsInFile).toBe(false);
    expect(parsed.settings).toEqual(DEFAULT_SETTINGS);
    expect(parsed.notes).toHaveLength(2);
  });
});
