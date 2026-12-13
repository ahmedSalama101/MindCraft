import { beforeEach, describe, expect, it } from "vitest";
import { MemoryStorage } from "./test-setup";
import { AI_KEY, DOCS, WORKSPACE_KEY, clearDocs, readDoc, readRecord, writeDoc } from "./store";
import type { Workspace } from "./store";
import { LEGACY_SETTINGS_KEY, NOTES_KEYS, migrateLegacyPreferences, migrateLocalStorage, parseLegacyWorkspace, readLegacyWorkspace, sameWorkspace } from "./migrate";
import { DEFAULT_SETTINGS, readSettings, resetSettings } from "./settings";

const legacyBlob = JSON.stringify({
  notes: [
    { id: "note0001", title: "First", folder: "", content: "# First\n\nhello", created: 10, updated: 11 },
    { id: "note0002", title: "Second", folder: "Work", content: "# Second", created: 12, updated: 13 },
  ],
  folders: ["Work"],
});

let storage: MemoryStorage;

beforeEach(async () => {
  await clearDocs();
  await resetSettings();
  storage = new MemoryStorage();
});


  it("keeps every note in a legacy blob, including the ones the old parser dropped", () => {
    // The one-time upgrade of an existing install. QA measured 1 of 4 kept on a blob like this one: one
    // fine note, one with a blank title, one with an unusable id, and one repeating an id already seen.
    // Dropping any of them here loses a note before the repairing load can ever see it.
    const blob = JSON.stringify({
      notes: [
        { id: "keep0001", title: "Fine", folder: "", content: "one", created: 1, updated: 1 },
        { id: "blank001", title: "   ", folder: "", content: "\n  \nNo title here", created: 2, updated: 2 },
        { id: "not an id!", title: "Bad id", folder: "", content: "three", created: 3, updated: 3 },
        { id: "keep0001", title: "Same id again", folder: "", content: "four", created: 4, updated: 4 },
      ],
      folders: [],
    });
    const parsed = parseLegacyWorkspace(blob);
    if (!parsed) throw new Error("the legacy blob was not readable");
    expect(parsed.notes).toHaveLength(4);
    expect(new Set(parsed.notes.map((n) => n.id)).size).toBe(4);
    expect(parsed.notes.map((n) => n.content).sort()).toEqual(["\n  \nNo title here", "four", "one", "three"]);
    expect(parsed.notes.find((n) => n.content === "\n  \nNo title here")!.title).toBe("No title here");
  });
describe("reading the old localStorage copy", () => {
  it("keeps the notes and folders", () => {
    const parsed = parseLegacyWorkspace(legacyBlob);
    expect(parsed?.notes.map((n) => n.title)).toEqual(["First", "Second"]);
    expect(parsed?.folders).toEqual(["Work"]);
  });

  it("refuses corrupt data instead of returning half of it", () => {
    expect(parseLegacyWorkspace("{not json")).toBeNull();
    expect(parseLegacyWorkspace(JSON.stringify({ folders: ["Work"] }))).toBeNull();
    expect(parseLegacyWorkspace(null)).toBeNull();
  });

  it("says how much of the blob it could not read", () => {
    const read = readLegacyWorkspace(JSON.stringify({ notes: [{ id: "keep0001", title: "Fine", folder: "", content: "x", created: 1, updated: 1 }, "junk"], folders: [] }));
    expect(read.status).toBe("read");
    if (read.status !== "read") return;
    expect(read.total).toBe(2);
    expect(read.notes).toHaveLength(1);
    expect(read.skipped.map((skip) => skip.reason)).toEqual(["not an object"]);
    expect(readLegacyWorkspace(null).status).toBe("absent");
    expect(readLegacyWorkspace("{not json").status).toBe("unreadable");
  });

  it("accepts a notebook whose notes were all deleted", () => {
    expect(parseLegacyWorkspace(JSON.stringify({ notes: [], folders: [] }))).toEqual({ notes: [], folders: [] });
  });

  it("compares what was written with what came back", () => {
    const a: Workspace = { notes: parseLegacyWorkspace(legacyBlob)!.notes, folders: ["Work"] };
    expect(sameWorkspace(a, { ...a })).toBe(true);
    expect(sameWorkspace(a, { ...a, folders: [] })).toBe(false);
  });
});

describe("the one-time migration", () => {
  it("does nothing when there is nothing old to move", async () => {
    expect(await migrateLocalStorage(storage)).toEqual({ status: "nothing-to-migrate" });
  });

  it("moves the notes into IndexedDB and only then removes the old key", async () => {
    storage.setItem("mindcraft:v1", legacyBlob);
    const outcome = await migrateLocalStorage(storage);
    expect(outcome.status).toBe("migrated");
    const stored = await readDoc<Workspace>(WORKSPACE_KEY);
    expect(stored?.notes.map((n) => n.title)).toEqual(["First", "Second"]);
    expect(storage.getItem("mindcraft:v1")).toBeNull();
    for (const key of NOTES_KEYS) expect(storage.getItem(key)).toBeNull();
  });

  it("also moves a pre-rename key", async () => {
    storage.setItem("mdcraft:v1", legacyBlob);
    expect((await migrateLocalStorage(storage)).status).toBe("migrated");
    expect(storage.getItem("mdcraft:v1")).toBeNull();
    expect(await readDoc<Workspace>(WORKSPACE_KEY)).not.toBeNull();
  });

  it("keeps the old copy when the write fails, so nothing is lost", async () => {
    storage.setItem("mindcraft:v1", legacyBlob);
    const original = IDBObjectStore.prototype.put;
    IDBObjectStore.prototype.put = function failingPut() {
      throw new DOMException("The quota has been exceeded.", "QuotaExceededError");
    } as typeof original;
    let outcome;
    try {
      outcome = await migrateLocalStorage(storage);
    } finally {
      IDBObjectStore.prototype.put = original;
    }
    expect(outcome.status).toBe("failed");
    expect(storage.getItem("mindcraft:v1")).toBe(legacyBlob);
    expect(await readDoc(WORKSPACE_KEY)).toBeNull();
  });

  it("keeps the old copy when a record in it cannot be read, and says how many", async () => {
    // This is the one path that deletes its own source. A record it cannot take is a note that would
    // otherwise be gone for good, so the source stays and the person is told.
    const partly = JSON.stringify({
      notes: [
        { id: "note0001", title: "Readable", folder: "", content: "here", created: 1, updated: 1 },
        "not a note at all",
      ],
      folders: [],
    });
    storage.setItem("mindcraft:v1", partly);
    const outcome = await migrateLocalStorage(storage);
    expect(outcome.status).toBe("migrated");
    if (outcome.status !== "migrated") return;
    expect(outcome.notes.map((n) => n.title)).toEqual(["Readable"]);
    expect(outcome.keptSource).toMatch(/1 of the 2 records/);
    expect(storage.getItem("mindcraft:v1"), "the old copy is still there").toBe(partly);
    expect((await readDoc<Workspace>(WORKSPACE_KEY))?.notes.map((n) => n.title)).toEqual(["Readable"]);
  });

  it("refuses rather than writing an empty notebook over notes it cannot read", async () => {
    // Every record unreadable used to read as an empty notebook: the migration wrote it and deleted the
    // only copy of the notes.
    const nothing = JSON.stringify({ notes: ["junk", 42], folders: [] });
    storage.setItem("mindcraft:v1", nothing);
    const outcome = await migrateLocalStorage(storage);
    expect(outcome.status).toBe("failed");
    if (outcome.status === "failed") expect(outcome.error).toMatch(/left exactly as they are/);
    expect(storage.getItem("mindcraft:v1")).toBe(nothing);
    expect(await readDoc(WORKSPACE_KEY), "nothing was written").toBeNull();
  });

  it("says which records it had to repair, so a repaired note is not a silent change", async () => {
    const blob = JSON.stringify({
      notes: [
        { id: "note0001", title: "Fine", folder: "", content: "one", created: 1, updated: 1 },
        { id: "not an id!", title: "", folder: "", content: "two", created: 2, updated: 2 },
      ],
      folders: [],
    });
    storage.setItem("mindcraft:v1", blob);
    const outcome = await migrateLocalStorage(storage);
    expect(outcome.status).toBe("migrated");
    if (outcome.status !== "migrated") return;
    expect(outcome.keptSource).toMatch(/repaired/);
    expect(outcome.notes).toHaveLength(2);
    expect(storage.getItem("mindcraft:v1"), "every record was taken, so the source can go").toBeNull();
  });

  it("keeps the old copy when the data cannot be read", async () => {
    storage.setItem("mindcraft:v1", "{not json");
    const outcome = await migrateLocalStorage(storage);
    expect(outcome.status).toBe("failed");
    expect(storage.getItem("mindcraft:v1")).toBe("{not json");
  });

  it("does not overwrite a notebook that is already in IndexedDB", async () => {
    const newer: Workspace = { notes: [{ id: "note0009", title: "Already here", folder: "", content: "", created: 1, updated: 1 }], folders: [] };
    await (await import("./store")).writeDoc(WORKSPACE_KEY, newer);
    storage.setItem("mindcraft:v1", legacyBlob);
    const outcome = await migrateLocalStorage(storage);
    expect(outcome.status).toBe("already-migrated");
    expect((await readDoc<Workspace>(WORKSPACE_KEY))?.notes[0].title).toBe("Already here");
    // the stale copy is cleared so it cannot come back later
    expect(storage.getItem("mindcraft:v1")).toBeNull();
  });

  it("moves a remembered AI key and removes it only after the write", async () => {
    storage.setItem("mindcraft:ai:v1", JSON.stringify({ provider: "gemini", apiKey: "AIza-test", baseUrl: "x", model: "m" }));
    const outcome = await migrateLocalStorage(storage);
    expect(outcome.status).toBe("nothing-to-migrate");
    expect(await readDoc(AI_KEY)).toMatchObject({ provider: "gemini", apiKey: "AIza-test" });
    expect(storage.getItem("mindcraft:ai:v1")).toBeNull();
  });

  it("is safe to run twice", async () => {
    storage.setItem("mindcraft:v1", legacyBlob);
    await migrateLocalStorage(storage);
    const second = await migrateLocalStorage(storage);
    expect(second.status).toBe("already-migrated");
    expect((await readDoc<Workspace>(WORKSPACE_KEY))?.notes).toHaveLength(2);
  });
});

describe("preferences from before the settings store (ADR-0012 amendment 1, rule 3b)", () => {
  it("finds nothing on a device that never had them, and writes nothing", async () => {
    expect(await migrateLegacyPreferences()).toEqual({ status: "none" });
    expect((await readSettings()).found).toBe(false);
  });

  it("moves a record out of the old store, validates it, and deletes the old copy", async () => {
    await writeDoc(LEGACY_SETTINGS_KEY, { theme: "light", accentHue: 120, uiFontSize: 18 });
    const outcome = await migrateLegacyPreferences();
    expect(outcome.status).toBe("migrated");
    const { settings, found } = await readSettings();
    expect(found).toBe(true);
    expect(settings.theme).toBe("light");
    expect(settings.accentHue).toBe(120);
    expect(settings.uiFontSize).toBe(18);
    expect(settings.editorFontSize, "a field the old record did not have takes its default").toBe(DEFAULT_SETTINGS.editorFontSize);
    expect(await readRecord(DOCS, LEGACY_SETTINGS_KEY), "the old copy goes once the new one is proven").toBeNull();
  });

  it("repairs what it can and says what it repaired", async () => {
    await writeDoc(LEGACY_SETTINGS_KEY, { theme: "chartreuse", accentHue: 9000 });
    const outcome = await migrateLegacyPreferences();
    expect(outcome.status).toBe("migrated");
    if (outcome.status !== "migrated") return;
    expect(outcome.problems.map((p) => p.field)).toEqual(expect.arrayContaining(["theme", "accentHue"]));
    const { settings } = await readSettings();
    expect(settings.theme).toBe(DEFAULT_SETTINGS.theme);
    expect(settings.accentHue).toBe(360);
  });

  it("leaves a record that is not a record exactly where it is, and says so", async () => {
    // Never silently dropped: it stays in the old store, the app runs on the defaults, and Settings shows
    // the sentence so the person can reset and clear it.
    await writeDoc(LEGACY_SETTINGS_KEY, "not a preferences record");
    const outcome = await migrateLegacyPreferences();
    expect(outcome.status).toBe("unreadable");
    expect(await readRecord(DOCS, LEGACY_SETTINGS_KEY)).toBe("not a preferences record");
    expect((await readSettings()).found).toBe(false);
  });
});
