import { beforeEach, describe, expect, it } from "vitest";
import { type BackupSpace, buildBackup, buildSpacesBackup, parseSpacesBackup } from "./backup";
import { restoreSpacesBackup } from "./restore";
import { ensureSpaces, liveSpaces, readSpaces, rememberSpace, workspaceKey } from "./spaces";
import { clearDocs, readDoc, setStoreUnreadable, writeDoc } from "./store";
import { readSettings, resetSettings } from "./settings";
import { blobToBase64, clearFiles, getFile, listFiles, restoreFile } from "./attachments";
import { importRevisions, readRevisions } from "./revisions";
import type { Note } from "./notes";

const noteIn = (id: string, title: string, content = `# ${title}\n`, extra: Partial<Note> = {}): Note => ({
  id,
  title,
  folder: "",
  content,
  created: 1,
  updated: 1,
  ...extra,
});

const home: BackupSpace = {
  id: "space-one",
  name: "Home",
  created: 10,
  notes: [noteIn("home0001", "Ideas", "# Ideas\n\nhome"), noteIn("home0002", "Later", "later")],
  folders: ["Work"],
};
const client: BackupSpace = {
  id: "space-two",
  name: "Client",
  created: 20,
  notes: [noteIn("work0001", "Brief", "# Brief\n\nwork")],
  folders: [],
};
const old: BackupSpace = {
  id: "space-old",
  name: "Old",
  created: 5,
  deletedAt: 99,
  notes: [noteIn("old00001", "Left behind", "old")],
  folders: [],
};

/** A device that has started at least once: one default space, and nothing in it. */
async function started(): Promise<string> {
  const result = await ensureSpaces();
  if (result.status !== "ready") throw new Error(`the device did not start: ${result.status}`);
  return liveSpaces(result.spaces)[0].id;
}

const fileOf = async (spaces: BackupSpace[], currentSpaceId = "", revisions: Record<string, unknown> = {}) => {
  const { blob } = await buildSpacesBackup(spaces, revisions as never, undefined, currentSpaceId);
  return parseSpacesBackup(await blob.text());
};

beforeEach(async () => {
  setStoreUnreadable(false);
  await clearDocs();
  await resetSettings();
  await clearFiles();
});

describe("a restore of a file that carries several spaces", () => {
  it("puts every space back, byte for byte, with its name, its folders and its deleted stamp", async () => {
    const device = await started();
    const parsed = await fileOf([home, client, old], home.id);

    const outcome = await restoreSpacesBackup(parsed, { now: 1000 });
    expect(outcome.status).toBe("restored");
    if (outcome.status !== "restored") return;

    expect(await readDoc(workspaceKey(home.id))).toMatchObject({ notes: home.notes, folders: home.folders, rev: 1 }); // the revision is the one addition (SPACES_DATA_CONTRACT §11)
    expect(await readDoc(workspaceKey(client.id))).toMatchObject({ notes: client.notes, folders: client.folders, rev: 1 }); // the revision is the one addition (SPACES_DATA_CONTRACT §11)
    expect(await readDoc(workspaceKey(old.id))).toMatchObject({ notes: old.notes, folders: old.folders, rev: 1 }); // the revision is the one addition (SPACES_DATA_CONTRACT §11)

    const record = await readSpaces();
    if (record.status !== "ok") throw new Error("the index went missing");
    const listed = record.index.spaces.find((space) => space.id === old.id);
    expect(listed?.name).toBe("Old");
    expect(listed?.deletedAt, "a space that was deleted stays deleted").toBe(99);
    expect(record.index.spaces.find((space) => space.id === home.id)?.name).toBe("Home");
    // The device's own default space is still there: a restore adds, it does not replace the device.
    expect(record.index.spaces.map((space) => space.id)).toContain(device);

    expect(outcome.report.spaces.map((space) => ({ id: space.id, created: space.created, added: space.added, deleted: space.deleted }))).toEqual([
      { id: home.id, created: true, added: 2, deleted: false },
      { id: client.id, created: true, added: 1, deleted: false },
      { id: old.id, created: true, added: 1, deleted: true },
    ]);
    expect(outcome.report.spaceProblems).toEqual([]);
  });

  it("puts a favourite back with its note, at the moment it was favourited", async () => {
    await started();
    const fav: BackupSpace = {
      id: "space-fav", name: "Home", created: 10,
      notes: [noteIn("fav00001", "Kept", "kept", { favouritedAt: 700 })],
      folders: [],
    };
    const outcome = await restoreSpacesBackup(await fileOf([fav], fav.id), { now: 1000 });
    expect(outcome.status).toBe("restored");

    const doc = await readDoc<{ notes: Note[] }>(workspaceKey("space-fav"));
    expect(doc?.notes[0].favouritedAt).toBe(700);
  });

  it("leaves the device in the space it was in, not the one the file says was open", async () => {
    const device = await started();
    await restoreSpacesBackup(await fileOf([home, client]), { now: 1000 });
    await rememberSpace(device);
    await rememberSpace(client.id);

    const parsed = await fileOf([home, client], home.id);
    const outcome = await restoreSpacesBackup(parsed, { now: 2000 });
    expect(outcome.status).toBe("restored");
    if (outcome.status !== "restored") return;
    expect((await readSettings()).settings.currentSpaceId, "the file does not move the person").toBe(client.id);
    expect(outcome.report.currentSpaceId).toBe(client.id);
  });

  it("adds nothing the second time it is given the same file", async () => {
    await started();
    const first = await restoreSpacesBackup(await fileOf([home, client]), { now: 1000 });
    const second = await restoreSpacesBackup(await fileOf([home, client]), { now: 2000 });
    expect(first.status).toBe("restored");
    expect(second.status).toBe("restored");
    if (second.status !== "restored") return;
    expect(second.report.spaces.map((space) => space.added)).toEqual([0, 0]);
    expect(second.report.spaces.map((space) => space.already)).toEqual([2, 1]);
    const record = await readDoc<{ notes: Note[] }>(workspaceKey(home.id));
    expect(record?.notes).toHaveLength(2);
  });

  it("keeps both notes when the device already has one under the same id with other text", async () => {
    await started();
    await writeDoc(workspaceKey(home.id), { notes: [noteIn("home0001", "Mine", "my own text")], folders: [] });

    const outcome = await restoreSpacesBackup(await fileOf([home]), { now: 1000 });
    expect(outcome.status).toBe("restored");
    if (outcome.status !== "restored") return;
    expect(outcome.report.spaces[0].keptBoth).toBe(1);
    const record = await readDoc<{ notes: Note[] }>(workspaceKey(home.id));
    expect(record?.notes.map((note) => note.title).sort()).toEqual(["Ideas (imported copy)", "Later", "Mine"]);
  });

  it("writes version history only for the notes the file brought in", async () => {
    await started();
    const parsed = await fileOf([home], "", {
      home0001: [{ at: 5, title: "Ideas", content: "# older\n", folder: "" }],
      nothere01: [{ at: 6, title: "Elsewhere", content: "x", folder: "" }],
    });

    const outcome = await restoreSpacesBackup(parsed, { now: 1000 });
    expect(outcome.status).toBe("restored");
    if (outcome.status !== "restored") return;
    expect(outcome.report.revisions).toEqual({ written: 1, failed: 0 });
    expect(await readRevisions("home0001")).toHaveLength(1);
    expect(await readRevisions("nothere01"), "a file cannot write history for a note it did not bring").toEqual([]);
  });
});

describe("a version 4 file, which has no spaces in it", () => {
  it("lands in the space that is open and leaves the others alone", async () => {
    const device = await started();
    await restoreSpacesBackup(await fileOf([client]), { now: 1000 });
    await rememberSpace(device);

    const { blob } = await buildBackup([noteIn("v4n00001", "From an old file")], ["Old folder"]);
    const parsed = parseSpacesBackup(await blob.text());
    expect(parsed.spaces[0].id).toBe("");

    const outcome = await restoreSpacesBackup(parsed, { now: 2000 });
    expect(outcome.status).toBe("restored");
    if (outcome.status !== "restored") return;
    expect(outcome.report.spaces[0].id).toBe(device);

    const current = await readDoc<{ notes: Note[]; folders: string[] }>(workspaceKey(device));
    expect(current?.notes.map((note) => note.title)).toEqual(["From an old file"]);
    expect(current?.folders).toEqual(["Old folder"]);
    // The other space was not touched by a file that never mentioned it.
    expect(await readDoc(workspaceKey(client.id))).toMatchObject({ notes: client.notes, folders: client.folders, rev: 1 }); // the revision is the one addition (SPACES_DATA_CONTRACT §11)
  });

  it("can be pointed at a space other than the open one", async () => {
    await started();
    await restoreSpacesBackup(await fileOf([client]), { now: 1000 });
    const { blob } = await buildBackup([noteIn("v4n00002", "Elsewhere")], []);
    const parsed = parseSpacesBackup(await blob.text());

    const outcome = await restoreSpacesBackup(parsed, { now: 2000, targetSpaceId: client.id });
    expect(outcome.status).toBe("restored");
    const record = await readDoc<{ notes: Note[] }>(workspaceKey(client.id));
    expect(record?.notes.map((note) => note.title)).toContain("Elsewhere");
  });
});

describe("attachment bytes in a restore", () => {
  const seed = (id: string, name: string, byte: number) =>
    restoreFile({ id, name, type: "image/png", blob: new Blob([new Uint8Array([byte, byte, byte])]) });

  it("points a restored note at the copy that arrived with it when the id was already taken", async () => {
    await started();
    const incoming = new Blob([new Uint8Array([9, 9, 9])]);
    const space: BackupSpace = {
      id: "space-one",
      name: "Home",
      created: 10,
      notes: [noteIn("home0001", "With a file", "![](" + "attach:file0001" + ")")],
      folders: [],
    };
    // Built before the local file is seeded: fake-indexeddb hands a stored Blob back as a plain object, so
    // packing a stored file is a browser test (lib/backup.test.ts says the same). The bytes go in by hand.
    const { blob } = await buildSpacesBackup([space]);
    const raw = JSON.parse(await blob.text());
    raw.files = [{ id: "file0001", name: "incoming.png", type: "image/png", size: 3, data: await blobToBase64(incoming) }];
    await seed("file0001", "local.png", 1);
    const parsed = parseSpacesBackup(JSON.stringify(raw));

    const outcome = await restoreSpacesBackup(parsed, { now: 1000 });
    expect(outcome.status).toBe("restored");
    if (outcome.status !== "restored") return;
    expect(outcome.report.files.keptSeparately).toBe(1);

    // The local file is untouched, both copies exist, and the note points at the one that came with it.
    expect((await getFile("file0001"))?.name).toBe("local.png");
    const record = await readDoc<{ notes: Note[] }>(workspaceKey(space.id));
    const reference = record?.notes[0].content.match(/attach:([A-Za-z0-9_-]+)/)?.[1];
    expect(reference, "the note points at a file that is here").toBeTruthy();
    expect(reference).not.toBe("file0001");
    expect((await getFile(reference as string))?.name).toBe("incoming.png");
    expect((await listFiles()).map((file) => file.name).sort()).toEqual(["incoming.png", "local.png"]);
  });

  it("refuses a file whose bytes cannot be read, before anything is written", async () => {
    // "!!!!" is not base64: the bytes cannot be rebuilt, so the file cannot be restored. The refusal now
    // happens at the reader, which is before a single byte or note reaches the device.
    const device = await started();
    const space: BackupSpace = {
      id: "space-one",
      name: "Home",
      created: 10,
      notes: [noteIn("home0001", "Needs a file", "![](" + "attach:file0002" + ")")],
      folders: [],
    };
    const { blob } = await buildSpacesBackup([space]);
    const raw = JSON.parse(await blob.text());
    raw.files = [{ id: "file0002", name: "broken.png", type: "image/png", size: 3, data: "!!!!" }];
    expect(() => parseSpacesBackup(JSON.stringify(raw))).toThrow(/not readable/);

    expect(await readDoc(workspaceKey(device)), "the open space was not written").toBeNull();
    expect(await readDoc(workspaceKey(space.id))).toBeNull();
    expect(await listFiles(), "no bytes were written either").toEqual([]);
  });

  it("refuses a file whose bytes were cut short, even when no note needs them", async () => {
    // It used to restore the notes and report the one bad file. A restore is now all or nothing: the file
    // was cut in the middle somewhere, and what else was cut cannot be known from what is left.
    await started();
    const space: BackupSpace = { id: "space-one", name: "Home", created: 10, notes: [noteIn("home0001", "No files")], folders: [] };
    const { blob } = await buildSpacesBackup([space]);
    const raw = JSON.parse(await blob.text());
    raw.files = [{ id: "file0003", name: "broken.png", type: "image/png", size: 99, data: "AQID" }];
    expect(() => parseSpacesBackup(JSON.stringify(raw))).toThrow(/cut short/);
    expect(await readDoc(workspaceKey(space.id))).toBeNull();
  });

  it("leaves no attachment bytes and no space entry behind when the write itself fails", async () => {
    // The bytes are written first, so a write that fails after them has to take them out again: a refusal
    // that leaves the device changed is not a refusal.
    const device = await started();
    const space: BackupSpace = {
      id: "space-new",
      name: "From a file",
      created: 10,
      notes: [noteIn("home0001", "With a file", "![](attach:file0009)")],
      folders: [],
    };
    const { blob } = await buildSpacesBackup([space]);
    const raw = JSON.parse(await blob.text());
    raw.files = [{ id: "file0009", name: "photo.png", type: "image/png", size: 3, data: "AQID" }];
    const parsed = parseSpacesBackup(JSON.stringify(raw));

    const original = IDBObjectStore.prototype.put;
    IDBObjectStore.prototype.put = function failingPut() {
      throw new DOMException("The quota has been exceeded.", "QuotaExceededError");
    } as typeof original;
    let outcome;
    try {
      outcome = await restoreSpacesBackup(parsed, { now: 1000 });
    } finally {
      IDBObjectStore.prototype.put = original;
    }

    expect(outcome.status).toBe("failed");
    expect(await listFiles(), "the bytes this restore wrote went back").toEqual([]);
    expect(await readDoc(workspaceKey(space.id)), "no note was written").toBeNull();
    const index = await readSpaces();
    expect(index.status).toBe("ok");
    if (index.status === "ok") {
      expect(index.index.spaces.map((s) => s.id), "the space it listed went back too").toEqual([device]);
    }
  });
});

describe("a restore that cannot run", () => {
  it("refuses when the store could not be read at start, rather than writing over it", async () => {
    const device = await started();
    await writeDoc(workspaceKey(device), { notes: [noteIn("home0001", "Still here")], folders: [] });
    setStoreUnreadable(true);

    const outcome = await restoreSpacesBackup(await fileOf([home]), { now: 1000 });
    expect(outcome.status).toBe("refused");
    if (outcome.status === "refused") expect(outcome.reason).toMatch(/could not read your notes/);
    expect(await readDoc(workspaceKey(device))).toEqual({ notes: [noteIn("home0001", "Still here")], folders: [] });
  });

  it("refuses a file with nothing in it at the reader, before anything is written", async () => {
    await started();
    const text = JSON.stringify({ app: "mindcraft", version: 5, spaces: [], files: [], revisions: {} });
    expect(() => parseSpacesBackup(text)).toThrow(/holds no space/);
  });

  it("refuses to land a single-notebook file in a space that is gone", async () => {
    await started();
    const { blob } = await buildBackup([noteIn("v4n00003", "Nowhere")], []);
    const parsed = parseSpacesBackup(await blob.text());
    const outcome = await restoreSpacesBackup(parsed, { targetSpaceId: "11111111-2222-4333-8444-555555555555" });
    expect(outcome.status).toBe("refused");
    if (outcome.status === "refused") expect(outcome.reason).toMatch(/not on this device/);
  });
});

describe("the report a restore gives", () => {
  it("counts what committed, not what the file listed", async () => {
    await started();
    const space: BackupSpace = {
      id: "space-one",
      name: "Home",
      created: 10,
      notes: [noteIn("home0001", "One"), noteIn("home0002", "Two")],
      folders: [],
    };
    const { blob } = await buildSpacesBackup([space]);
    const raw = JSON.parse(await blob.text());
    // A third note with no title: the title is rebuilt from its own first line, so the note comes in and the
    // file is not refused over a name. The count is still what committed, not what the file listed.
    raw.spaces[0].notes.push({ id: "home0003", title: "", content: "no title" });
    const parsed = parseSpacesBackup(JSON.stringify(raw));

    const outcome = await restoreSpacesBackup(parsed, { now: 1000 });
    expect(outcome.status).toBe("restored");
    if (outcome.status !== "restored") return;
    expect(outcome.report.spaces[0].added).toBe(3);
    const record = await readDoc<{ notes: Note[] }>(workspaceKey(space.id));
    expect(record?.notes).toHaveLength(3);
    expect(record?.notes.find((n) => n.id === "home0003")?.title).toBe("no title");
  });

  it("names the space it wrote into and whether it had to make it", async () => {
    const device = await started();
    const outcome = await restoreSpacesBackup(await fileOf([home]), { now: 1000 });
    expect(outcome.status).toBe("restored");
    if (outcome.status !== "restored") return;
    expect(outcome.report.spaces[0]).toMatchObject({ id: home.id, name: "Home", created: true });
    expect(outcome.report.currentSpaceId).toBe(device);
    expect(outcome.report.settingsApplied).toBe(true);
  });
});

describe("history written by a restore", () => {
  it("keeps a log the device already has and appends the file's versions", async () => {
    await started();
    await importRevisions({ home0001: [{ at: 1, title: "Ideas", content: "one", folder: "" }] });
    const parsed = await fileOf([home], "", { home0001: [{ at: 2, title: "Ideas", content: "two", folder: "" }] });

    await restoreSpacesBackup(parsed, { now: 1000 });
    expect((await readRevisions("home0001")).map((revision) => revision.at)).toEqual([1, 2]);
  });
});
