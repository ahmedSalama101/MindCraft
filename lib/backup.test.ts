import { readFileSync } from "node:fs";
import path from "node:path";
import { revisionsForImport } from "./backup";
import { describe, expect, it } from "vitest";
import {
  BACKUP_VERSION,
  BackupError,
  IMPORTED_SPACE_NAME,
  MAX_BACKUP_SPACES,
  SINGLE_NOTEBOOK_VERSION,
  type BackupSpace,
  buildBackup,
  buildSpacesBackup,
  parseBackup,
  parseSpacesBackup,
} from "./backup";
import { base64ToBlob, blobToBase64, clearFiles, listFiles, putFile, restoreFile, urlFor } from "./attachments";
import { NOTE_CONTENT_LIMIT, type Note } from "./notes";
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
    expect(BACKUP_VERSION, "the newest format this build reads").toBe(5);
    expect(SINGLE_NOTEBOOK_VERSION, "the one-notebook format this writer still writes").toBe(4);
    expect(bytes).toBe(0);

    const parsed = JSON.parse(await blob.text());
    expect(parsed.app).toBe("mindcraft");
    expect(parsed.version).toBe(SINGLE_NOTEBOOK_VERSION);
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

  it("keeps every note, repairing an id or a title the file cannot use", () => {
    // The contract changed on 2026-12-10. An import used to drop a note whose id was unusable or whose title
    // was empty, and report a count: the note's text was lost and the person had to work out which one it
    // was. An id and a title are the two things that can be rebuilt without touching a word of the note, so
    // they are rebuilt and reported, and a repeated id is still kept as a marked copy.
    const parsed = parseBackup(JSON.stringify({
      app: "mindcraft",
      notes: [
        { id: "abcd1234", title: "keep" },
        { id: "abcd1234", title: "duplicate" },
        { id: "bad id", title: "bad id" },
        { title: "no id" },
      ],
    }));
    expect(parsed.notes.map((n) => n.title)).toEqual(["keep", "duplicate", "bad id", "no id"]);
    expect(parsed.notes.map((n) => n.id).slice(0, 2), "a repeated id stays as the file wrote it, for the import to copy").toEqual(["abcd1234", "abcd1234"]);
    expect(new Set(parsed.notes.map((n) => n.id)).size, "the other two got ids of their own").toBe(3);
    expect(parsed.keptDuplicates).toEqual([{ title: "duplicate" }]);
    expect(parsed.noteSkips, "nothing was dropped").toEqual([]);
    expect(parsed.repairs.ids).toBe(2);
  });

  it("refuses the whole file when one of its attachments cannot be read", () => {
    // It used to count the bad ones and import the rest, so a note using one came in pointing at bytes that
    // were never written. The file is now refused whole, and the device is not touched.
    const text = JSON.stringify({
      app: "mindcraft",
      version: 2,
      notes: [{ id: "abcd1234", title: "keep" }],
      files: [
        { id: "goodfile1", name: "a.txt", type: "text/plain", data: "AAAA" },
        { id: "bad file", name: "b.txt", type: "text/plain", data: "AAAA" },
        { id: "nodatafile", name: "c.txt", type: "text/plain" },
        null,
      ],
    });
    expect(() => parseBackup(text)).toThrow(BackupError);
    expect(() => parseBackup(text)).toThrow(/the attached file at position 2 has no usable id/);
  });

  it("refuses a version 1 file that carries attachments, rather than reading it as the oldest format", () => {
    // Version 1 never carried files. A file that says it is version 1 and carries them has lost its format
    // number or been edited, and reading it as version 1 is how its attachments used to disappear.
    const text = JSON.stringify({
      app: "mindcraft",
      version: 1,
      notes: [{ id: "abcd1234", title: "keep" }],
      files: [{ id: "goodfile1", data: "AAAA" }],
    });
    expect(() => parseBackup(text)).toThrow(/never carried attached files/);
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
    expect(parsed.version).toBe(SINGLE_NOTEBOOK_VERSION);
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
  for (const version of [2, 3, 4] as const) {
    it(`keeps the files of a version ${version} backup`, () => {
      const text = JSON.stringify({
        app: "mindcraft",
        version,
        exported: "2026-12-05T00:00:00.000Z",
        notes: NOTES,
        folders: [],
        files: [{ id: "file0001", name: "notes.txt", type: "text/plain", data: "AQID" }],
        ...(version >= 3 ? { revisions: {} } : {}),
        ...(version >= 4 ? { settings: DEFAULT_SETTINGS } : {}),
      });
      const parsed = parseBackup(text);
      expect(parsed.files).toHaveLength(1);
      expect(parsed.files[0].id).toBe("file0001");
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
  it("refuses a backup carrying more attachments than one import takes, instead of taking some", () => {
    const files = Array.from({ length: 2001 }, (_, i) => ({ id: `file${String(i).padStart(4, "0")}`, name: "a.txt", type: "text/plain", size: 3, data: "AQID" }));
    const text = JSON.stringify({ app: "mindcraft", version: 3, exported: "2026-12-05T00:00:00.000Z", notes: NOTES, folders: [], files, revisions: {} });
    expect(() => parseBackup(text)).toThrow(/one import takes at most 2,000/);
  });
});

describe("what an import reports about notes", () => {
  it("keeps every note the file lists and says which of them it had to repair", () => {
    const text = JSON.stringify({
      app: "mindcraft",
      version: 3,
      exported: "2026-12-05T00:00:00.000Z",
      notes: [
        { id: "aaaa1111", title: "kept", content: "" },
        { id: "bad id!", title: "x", content: "still here" },
        { id: "bbbb2222", title: "", content: "titled from this line" },
      ],
      folders: [],
      files: [],
      revisions: {},
    });
    const parsed = parseBackup(text);
    expect(parsed.noteCount).toBe(3);
    expect(parsed.notes).toHaveLength(3);
    expect(parsed.notes.map((n) => n.content)).toEqual(["", "still here", "titled from this line"]);
    expect(parsed.notes[2].title).toBe("titled from this line");
    expect(parsed.noteSkips).toEqual([]);
    expect(parsed.repairs).toMatchObject({ ids: 1, titles: 1 });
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
    const text = JSON.stringify({ app: "mindcraft", version: 6, exported: "2026-01-01", notes: NOTES, folders: [], files: [], revisions: {} });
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

/* ------------------------------------------------------------------------------------------------
 * Format 5: every space, and which one was open.
 * ---------------------------------------------------------------------------------------------- */

const spaceA: BackupSpace = {
  id: "space-one",
  name: "Home",
  created: 10,
  notes: [mk({ id: "home0001", title: "Ideas", content: "# Ideas\n\nhome" })],
  folders: ["Work"],
};
const spaceB: BackupSpace = {
  id: "space-two",
  name: "Client",
  created: 20,
  notes: [mk({ id: "work0001", title: "Brief", content: "# Brief\n\nwork" })],
  folders: [],
};
const spaceOld: BackupSpace = {
  id: "space-old",
  name: "Old",
  created: 5,
  deletedAt: 99,
  notes: [mk({ id: "old00001", title: "Left behind", content: "old" })],
  folders: [],
};

describe("a file that carries every space", () => {
  it("writes version 5 with each space, its name and the space that was open", async () => {
    await clearFiles();
    const { blob } = await buildSpacesBackup([spaceA, spaceB, spaceOld], {}, DEFAULT_SETTINGS, spaceB.id);
    const raw = JSON.parse(await blob.text());

    expect(raw.version).toBe(5);
    expect(raw.app).toBe("mindcraft");
    expect(raw.spaces.map((space: { id: string }) => space.id)).toEqual(["space-one", "space-two", "space-old"]);
    expect(raw.currentSpaceId).toBe("space-two");
    expect(raw.settings).toEqual(DEFAULT_SETTINGS);
    // The one-notebook fields are not written beside the spaces: two places to look is two places to drift.
    expect(raw.notes).toBeUndefined();
    expect(raw.folders).toBeUndefined();
  });

  it("carries a favourite on the note, because it is part of the note and not a second list", async () => {
    // A favourite kept in a list of ids would need that list to travel in the file too, and a file without
    // it would restore the notes and silently lose every star. On the note, it is already in the file.
    await clearFiles();
    const favourited: BackupSpace = {
      id: "space-fav",
      name: "Home",
      created: 10,
      notes: [mk({ id: "fav00001", title: "Kept", content: "kept", favouritedAt: 700 })],
      folders: [],
    };
    const { blob } = await buildSpacesBackup([favourited], {}, DEFAULT_SETTINGS, "space-fav");
    const parsed = parseSpacesBackup(await blob.text());
    expect(parsed.spaces[0].notes[0].favouritedAt).toBe(700);
    expect(parsed.spaceProblems).toEqual([]);
  });

  it("round-trips every space, its notes, folders, name and deleted stamp", async () => {
    await clearFiles();
    const { blob } = await buildSpacesBackup([spaceA, spaceB, spaceOld], {}, DEFAULT_SETTINGS, spaceA.id);
    const parsed = parseSpacesBackup(await blob.text());

    expect(parsed.version).toBe(5);
    expect(parsed.currentSpaceId).toBe("space-one");
    expect(parsed.spaceProblems).toEqual([]);
    expect(parsed.spaces.map((space) => ({ id: space.id, name: space.name, created: space.created, deletedAt: space.deletedAt, notes: space.notes, folders: space.folders }))).toEqual([
      { id: spaceA.id, name: spaceA.name, created: spaceA.created, deletedAt: undefined, notes: spaceA.notes, folders: spaceA.folders },
      { id: spaceB.id, name: spaceB.name, created: spaceB.created, deletedAt: undefined, notes: spaceB.notes, folders: spaceB.folders },
      { id: spaceOld.id, name: spaceOld.name, created: spaceOld.created, deletedAt: 99, notes: spaceOld.notes, folders: spaceOld.folders },
    ]);
  });

  it("is refused by the single-notebook reader instead of importing one space of it", () => {
    const text = JSON.stringify({
      app: "mindcraft",
      version: 5,
      exported: "2026-12-06T00:00:00.000Z",
      spaces: [spaceA, spaceB],
      currentSpaceId: spaceA.id,
      files: [],
      revisions: {},
      settings: DEFAULT_SETTINGS,
    });
    expect(() => parseBackup(text)).toThrow(BackupError);
    expect(() => parseBackup(text)).toThrow(/separate spaces/);
  });

  it("reads a version 4 file as one notebook that belongs to the space that is open", () => {
    const v4 = JSON.stringify({
      app: "mindcraft",
      version: 4,
      exported: "2026-12-01T00:00:00.000Z",
      notes: NOTES,
      folders: ["عمل"],
      files: [],
      revisions: {},
      settings: DEFAULT_SETTINGS,
    });
    const parsed = parseSpacesBackup(v4);
    expect(parsed.version).toBe(4);
    expect(parsed.spaces).toHaveLength(1);
    expect(parsed.spaces[0].id, "an empty id means the space that is open").toBe("");
    expect(parsed.spaces[0].notes.map((note) => note.title)).toEqual(["Ideas", "ملاحظة بالعربي"]);
    expect(parsed.spaces[0].folders).toEqual(["عمل"]);
    expect(parsed.currentSpaceId).toBe("");
  });

  it("refuses a version this build does not know, whole", () => {
    const text = JSON.stringify({ app: "mindcraft", version: 6, spaces: [spaceA], files: [], revisions: {} });
    expect(() => parseSpacesBackup(text)).toThrow(/newer version of MindCraft/);
  });

  it("refuses a spaces file with no list of spaces rather than reading it as empty", () => {
    const text = JSON.stringify({ app: "mindcraft", version: 5, exported: "2026-12-06", files: [], revisions: {} });
    expect(() => parseSpacesBackup(text)).toThrow(/no list of them/);
  });
});

describe("a spaces file that is damaged", () => {
  const file = (spaces: unknown[], extra: Record<string, unknown> = {}) =>
    JSON.stringify({ app: "mindcraft", version: 5, exported: "2026-12-06", spaces, files: [], revisions: {}, ...extra });

  it("refuses the file when it lists the same space twice, instead of reading one and dropping the other", () => {
    // Reading one of the two left the other copy's notes out of the restore, which is a partial restore
    // reported as a whole one.
    expect(() => parseSpacesBackup(file([spaceA, { ...spaceB, id: spaceA.id }]))).toThrow(/lists the space .* twice/);
  });

  it("names a space the file left unnamed, and reports the repair", () => {
    const parsed = parseSpacesBackup(file([{ ...spaceA, name: "   " }]));
    expect(parsed.spaces[0].name).toBe(IMPORTED_SPACE_NAME);
    expect(parsed.spaceProblems.join(" ")).toMatch(/no name/);
  });

  it("refuses a space with no list of notes, rather than reading the others and calling it a restore", () => {
    expect(() => parseSpacesBackup(file([{ ...spaceA, notes: "not a list" }, spaceB]))).toThrow(/where its notes should be/);
  });

  it("refuses a file with more spaces than one import takes, instead of taking some of them", () => {
    const many = Array.from({ length: MAX_BACKUP_SPACES + 3 }, (_, i) => ({ id: `space-${i}`, name: `Space ${i}`, created: i, notes: [], folders: [] }));
    expect(() => parseSpacesBackup(file(many))).toThrow(/one import takes at most 200/);
  });

  it("refuses the whole file when it holds a note too large to keep", () => {
    const huge = mk({ id: "huge0001", title: "Huge", content: "x".repeat(NOTE_CONTENT_LIMIT + 1) });
    expect(() => parseSpacesBackup(file([{ ...spaceA, notes: [spaceA.notes[0], huge] }]))).toThrow(/too large to keep/);
  });
});
