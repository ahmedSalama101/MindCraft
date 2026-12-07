import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { DOCS, SPACES_KEY, WORKSPACE_KEY, clearDocs, docKeys, readDoc, setStoreUnreadable, writeDoc } from "./store";
import type { Workspace } from "./store";
import {
  DEFAULT_SPACE_NAME,
  MAX_SPACE_NAME,
  RECOVERED_SPACE_NAME,
  SPACES_SCHEMA_VERSION,
  cleanSpaceName,
  createSpace,
  deleteSpace,
  ensureSpaces,
  listSpaces,
  liveSpaces,
  loadSpace,
  newSpaceId,
  openCurrentSpace,
  readSpaces,
  rememberSpace,
  renameSpace,
  resolveSpaceId,
  restoreSpace,
  switchSpace,
  validateSpaces,
  MIRROR_DELAY_MS,
  cancelMirror,
  mirrorCurrentSpace,
  mirrorOnHide,
  saveSpaceNotes,
  workspaceKey,
  writeMirror,
  writeSpaces,
} from "./spaces";
import type { MirrorRecord, Space, SpacesIndex } from "./spaces";
import type { Note } from "./notes";
import { findByTitle, trashedNotes } from "./notes";
import { readSettings, resetSettings } from "./settings";
import { runSearch } from "./search";
import { tagCounts } from "./tags";
import { renderMarkdown } from "./markdown";

/** A notebook shaped like a real one: two notes and a folder, so a copy that loses either is visible. */
const legacyNotebook = (): Workspace => ({
  notes: [
    { id: "note0001", title: "First", folder: "", content: "# First\n\nhello", created: 10, updated: 11 },
    { id: "note0002", title: "Second", folder: "Work", content: "# Second\n\nbody", created: 12, updated: 13 },
  ],
  folders: ["Work"],
});

const UUID_V4 = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

beforeEach(async () => {
  cancelMirror();
  setStoreUnreadable(false);
  await clearDocs();
  await resetSettings();
});

afterEach(() => {
  cancelMirror();
});

/** Real timers, short delays: fake timers stop the storage layer's own scheduling and every await hangs. */
const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

describe("a device that has never had spaces", () => {
  it("moves the notebook into the default space and keeps the old record as its mirror", async () => {
    // The migration's promise: the bytes are in the new place and they are the same bytes. The old record is
    // not deleted any more: it is kept, marked, as the mirror an older build reads, so the two cannot be
    // different notebooks - the mirror is rewritten from the space, never edited on its own.
    const before = legacyNotebook();
    await writeDoc(WORKSPACE_KEY, before);

    const result = await ensureSpaces();
    expect(result.status).toBe("ready");
    expect(result.migrated).toBe(true);

    const record = await readSpaces();
    if (record.status !== "ok") throw new Error(`the index was not written: ${record.status}`);
    expect(record.index.schemaVersion).toBe(SPACES_SCHEMA_VERSION);
    expect(record.index.spaces).toHaveLength(1);
    expect(record.index.spaces[0].name).toBe(DEFAULT_SPACE_NAME);
    expect(record.index.spaces[0].id).toMatch(UUID_V4);

    const copy = await readDoc<Workspace>(workspaceKey(record.index.spaces[0].id));
    expect(copy).toEqual(before);
    expect(JSON.stringify(copy)).toBe(JSON.stringify(before));

    expect(await readDoc<MirrorRecord>(WORKSPACE_KEY)).toEqual({ ...before, mirror: true });
  });

  it("gives an empty device one empty space rather than none", async () => {
    // A device with nothing stored still needs somewhere for the first note to land, and a space list of
    // length zero would leave the app with no notebook to open.
    const result = await ensureSpaces();
    expect(result.status).toBe("ready");
    expect(result.migrated).toBe(false);

    const record = await readSpaces();
    if (record.status !== "ok") throw new Error("the index was not written");
    expect(record.index.spaces).toHaveLength(1);
    expect(record.index.spaces[0].name).toBe(DEFAULT_SPACE_NAME);
    expect(await readDoc<Workspace>(workspaceKey(record.index.spaces[0].id))).toBeNull();
  });

  it("two starts at the same time make one space, not two", async () => {
    // Two tabs opened at once on a device that has never migrated both run this. Each used to write its own
    // index and its own copy, and the loser's record came back on the next start as a "Recovered" space
    // holding a second copy of the same notebook. The index is created in one transaction so only one wins.
    await writeDoc(WORKSPACE_KEY, legacyNotebook());
    const [a, b] = await Promise.all([ensureSpaces(), ensureSpaces()]);
    expect(a.status).toBe("ready");
    expect(b.status).toBe("ready");

    const record = await readSpaces();
    if (record.status !== "ok") throw new Error("the index was not written");
    expect(record.index.spaces).toHaveLength(1);
    expect(record.index.spaces[0].name).toBe(DEFAULT_SPACE_NAME);
    expect((await docKeys()).filter((k) => k.startsWith("workspace:"))).toHaveLength(1);
    expect((await readDoc<MirrorRecord>(WORKSPACE_KEY))?.mirror, "the old record is the mirror, not a second space").toBe(true);
    expect(await readDoc<Workspace>(workspaceKey(record.index.spaces[0].id))).toEqual(legacyNotebook());

    const next = await ensureSpaces();
    expect(next.recovered).toEqual([]);
    const after = await readSpaces();
    if (after.status !== "ok") throw new Error("the index went missing");
    expect(after.index.spaces).toHaveLength(1);
  });

  it("running it twice produces one space and no second copy", async () => {
    // Every start runs this. A second run that appends a space, or rewrites the record, is a bug that only
    // shows up on the second launch.
    await writeDoc(WORKSPACE_KEY, legacyNotebook());
    const first = await ensureSpaces();
    const firstRecord = await readSpaces();
    if (firstRecord.status !== "ok") throw new Error("the index was not written");

    const second = await ensureSpaces();
    expect(second.status).toBe("ready");
    expect(second.migrated).toBe(false);
    expect(first.status).toBe("ready");

    const secondRecord = await readSpaces();
    if (secondRecord.status !== "ok") throw new Error("the index went missing");
    expect(secondRecord.index.spaces).toHaveLength(1);
    expect(secondRecord.index.spaces).toEqual(firstRecord.index.spaces);
    expect((await docKeys()).filter((k) => k.startsWith("workspace:"))).toHaveLength(1);
  });
});

describe("a migration that cannot finish", () => {
  it("leaves the notebook where it is when the copy fails, and finishes on the next start", async () => {
    // A write that is refused must not cost anyone a note: the old key stays, the index does not point at a
    // record that was never written, and the next start with a working store completes the move.
    const before = legacyNotebook();
    await writeDoc(WORKSPACE_KEY, before);

    setStoreUnreadable(true);
    const failed = await ensureSpaces();
    if (failed.status !== "failed") throw new Error("a refused write was reported as a finished migration");
    expect(failed.error.length).toBeGreaterThan(0);

    expect(await readDoc<Workspace>(WORKSPACE_KEY)).toEqual(before);
    expect(await readSpaces()).toEqual({ status: "absent" });
    expect((await docKeys()).filter((k) => k.startsWith("workspace:"))).toHaveLength(0);

    setStoreUnreadable(false);
    const retried = await ensureSpaces();
    expect(retried.status).toBe("ready");
    expect(retried.migrated).toBe(true);
    const record = await readSpaces();
    if (record.status !== "ok") throw new Error("the retry did not write the index");
    expect(await readDoc<Workspace>(workspaceKey(record.index.spaces[0].id))).toEqual(before);
    expect((await readDoc<MirrorRecord>(WORKSPACE_KEY))?.mirror).toBe(true);
  });

  it("finishes a copy that a previous build left half done", async () => {
    // The index can exist while the old key is still here: a build that wrote the index and died before the
    // copy, or a delete that did not land. The next start has to finish it, not treat the index as proof.
    const before = legacyNotebook();
    const id = newSpaceId();
    await writeSpaces({ spaces: [{ id, name: DEFAULT_SPACE_NAME, created: 5 }], schemaVersion: SPACES_SCHEMA_VERSION });
    await writeDoc(WORKSPACE_KEY, before);

    const result = await ensureSpaces();
    expect(result.status).toBe("ready");
    expect(result.migrated).toBe(true);
    expect(await readDoc<Workspace>(workspaceKey(id))).toEqual(before);
    expect((await readDoc<MirrorRecord>(WORKSPACE_KEY))?.mirror).toBe(true);

    const record = await readSpaces();
    if (record.status !== "ok") throw new Error("the index went missing");
    expect(record.index.spaces).toHaveLength(1);
    expect(record.index.spaces[0].id).toBe(id);
  });

  it("treats the same notebook written with its keys in another order as the same notebook", async () => {
    // The proof of copy is deep equality, not a byte comparison: two records holding the same notes with
    // { folders, notes } ordered differently are one notebook, and refusing to finish over key order would
    // leave the device stuck between two identical copies with the old key never deleted.
    const legacy = legacyNotebook();
    const reordered = { folders: legacy.folders, notes: legacy.notes } as Workspace;
    const id = newSpaceId();
    await writeSpaces({ spaces: [{ id, name: DEFAULT_SPACE_NAME, created: 5 }], schemaVersion: SPACES_SCHEMA_VERSION });
    await writeDoc(workspaceKey(id), reordered);
    await writeDoc(WORKSPACE_KEY, legacy);

    const result = await ensureSpaces();
    expect(result.status).toBe("ready");
    expect(result.migrated).toBe(true);
    expect((await readDoc<MirrorRecord>(WORKSPACE_KEY))?.mirror).toBe(true);
  });

  it("refuses to overwrite a record that disagrees with the old notebook", async () => {
    // Two notebooks, neither of them provably the newer one. Overwriting either loses notes, so the
    // migration stops and says so, and both copies are still there for a person to look at.
    const legacy = legacyNotebook();
    const id = newSpaceId();
    const other: Workspace = { notes: [{ id: "note0009", title: "Only here", folder: "", content: "x", created: 1, updated: 2 }], folders: [] };
    await writeSpaces({ spaces: [{ id, name: DEFAULT_SPACE_NAME, created: 5 }], schemaVersion: SPACES_SCHEMA_VERSION });
    await writeDoc(workspaceKey(id), other);
    await writeDoc(WORKSPACE_KEY, legacy);

    const result = await ensureSpaces();
    expect(result.status).toBe("failed");
    expect(await readDoc<Workspace>(workspaceKey(id))).toEqual(other);
    expect(await readDoc<Workspace>(WORKSPACE_KEY)).toEqual(legacy);
  });
});

describe("records the index does not know about", () => {
  it("shows a record written by another build as a Recovered space, with its notes", async () => {
    // A key the index never listed is a notebook that exists. Hiding it would look exactly like losing it.
    const stray: Workspace = {
      notes: [{ id: "note0003", title: "Stray", folder: "", content: "kept", created: 20, updated: 21 }],
      folders: [],
    };
    const strayId = newSpaceId();
    await writeDoc(workspaceKey(strayId), stray);
    await writeDoc(WORKSPACE_KEY, legacyNotebook());

    const result = await ensureSpaces();
    expect(result.status).toBe("ready");
    expect(result.recovered).toEqual([strayId]);

    const record = await readSpaces();
    if (record.status !== "ok") throw new Error("the index was not written");
    expect(record.index.spaces).toHaveLength(2);
    const recovered = record.index.spaces.find((s) => s.id === strayId);
    expect(recovered?.name).toBe(RECOVERED_SPACE_NAME);
    expect(await readDoc<Workspace>(workspaceKey(strayId))).toEqual(stray);
  });

  it("recovers a stray record even when the index already exists", async () => {
    const id = newSpaceId();
    const strayId = newSpaceId();
    await writeSpaces({ spaces: [{ id, name: DEFAULT_SPACE_NAME, created: 5 }], schemaVersion: SPACES_SCHEMA_VERSION });
    await writeDoc(workspaceKey(strayId), { notes: [], folders: ["Later"] });

    const result = await ensureSpaces();
    expect(result.status).toBe("ready");
    expect(result.recovered).toEqual([strayId]);
    const record = await readSpaces();
    if (record.status !== "ok") throw new Error("the index went missing");
    expect(record.index.spaces.map((s) => s.id)).toEqual([id, strayId]);
  });
});

describe("reading the index", () => {
  it("tells absent apart from unreadable", async () => {
    // A first launch has no index; a damaged one has an index nobody can trust. Reporting both as "nothing
    // here" would rebuild the index over a real space list.
    expect(await readSpaces()).toEqual({ status: "absent" });

    await writeDoc(SPACES_KEY, { spaces: "not a list" });
    const damaged = await readSpaces();
    expect(damaged.status).toBe("invalid");

    const result = await ensureSpaces();
    expect(result.status).toBe("failed");
    expect(await readDoc(SPACES_KEY)).toEqual({ spaces: "not a list" });
  });

  it("rejects an index whose entries are not usable spaces", () => {
    const problems: unknown[] = [
      null,
      { spaces: [] },
      { spaces: [{ id: "", name: "Notes", created: 1 }], schemaVersion: 1 },
      { spaces: [{ id: "a", name: "", created: 1 }], schemaVersion: 1 },
      { spaces: [{ id: "a", name: "Notes", created: 1 }, { id: "a", name: "Again", created: 2 }], schemaVersion: 1 },
      { spaces: [{ id: "a", name: "Notes" }], schemaVersion: 1 },
    ];
    for (const raw of problems) expect(validateSpaces(raw).index, JSON.stringify(raw)).toBeNull();
    const good = validateSpaces({ spaces: [{ id: "a", name: "Notes", created: 1 }], schemaVersion: 1 });
    expect(good.index).toEqual({ spaces: [{ id: "a", name: "Notes", created: 1 }], schemaVersion: 1 });
    expect(good.problems).toEqual([]);
  });

  it("keeps a deleted space in the index but out of the live list", () => {
    // Soft delete: the record has to stay so it can be restored, and the live list is what the app shows.
    const index: SpacesIndex = {
      spaces: [
        { id: "a", name: "Notes", created: 1 },
        { id: "b", name: "Old", created: 2, deletedAt: 9 },
      ],
      schemaVersion: 1,
    };
    expect(liveSpaces(index.spaces).map((s) => s.id)).toEqual(["a"]);
    expect(validateSpaces(index).index).not.toBeNull();
  });
});

describe("resolving the current space", () => {
  it("falls back to the first live space for an unknown or missing id", () => {
    // A preference must never be a reason to refuse a notebook: a stale id from another install, or a
    // space that has since been deleted, opens the first space instead of an empty screen.
    const spaces = [
      { id: "a", name: "Notes", created: 1 },
      { id: "b", name: "Deleted", created: 2, deletedAt: 3 },
      { id: "c", name: "Work", created: 4 },
    ];
    expect(resolveSpaceId(spaces, "c")).toBe("c");
    expect(resolveSpaceId(spaces, "")).toBe("a");
    expect(resolveSpaceId(spaces, undefined)).toBe("a");
    expect(resolveSpaceId(spaces, "gone")).toBe("a");
    expect(resolveSpaceId(spaces, "b")).toBe("a");
    expect(resolveSpaceId([], "a")).toBe("");
  });
});

describe("space ids", () => {
  it("are UUIDs, and distinct", () => {
    const ids = new Set(Array.from({ length: 50 }, () => newSpaceId()));
    expect(ids.size).toBe(50);
    for (const id of ids) expect(id).toMatch(UUID_V4);
  });

  it("still produces a UUID when the browser has no randomUUID", () => {
    // randomUUID needs a secure context, and the app is meant to work when it is opened over plain HTTP on
    // a local network. getRandomValues is the fallback, and it has to produce a real v4 id, not a counter.
    const original = globalThis.crypto.randomUUID;
    Object.defineProperty(globalThis.crypto, "randomUUID", { value: undefined, configurable: true });
    try {
      const id = newSpaceId();
      expect(id).toMatch(UUID_V4);
    } finally {
      Object.defineProperty(globalThis.crypto, "randomUUID", { value: original, configurable: true });
    }
  });
});

/* ------------------------------------------------------------------------------------------------
 * The operations a surface calls, and the boundary between two spaces.
 * ---------------------------------------------------------------------------------------------- */

const noteIn = (id: string, title: string, content = `# ${title}\n`, extra: Partial<Note> = {}): Note => ({
  id,
  title,
  folder: "",
  content,
  created: 1,
  updated: 1,
  ...extra,
});

/** A device that has started at least once: one default space, and the legacy key already gone. */
async function started(): Promise<Space> {
  const result = await ensureSpaces();
  if (result.status !== "ready") throw new Error(`the device did not start: ${result.status}`);
  return liveSpaces(result.spaces)[0];
}

async function store(spaceId: string, notes: Note[], folders: string[] = []): Promise<void> {
  await writeDoc(workspaceKey(spaceId), { notes, folders });
}

describe("a space's name", () => {
  it("is trimmed, collapsed and capped, and an unusable one is empty rather than invented", () => {
    expect(cleanSpaceName("  Work   notes ")).toBe("Work notes");
    expect(cleanSpaceName("a\u0000b")).toBe("a b");
    expect(cleanSpaceName("x".repeat(200))).toHaveLength(MAX_SPACE_NAME);
    expect(cleanSpaceName("")).toBe("");
    expect(cleanSpaceName("   ")).toBe("");
    expect(cleanSpaceName(42)).toBe("");
  });
});

describe("creating a space", () => {
  it("adds it to the index and lists it as live", async () => {
    await started();
    const made = await createSpace("Work");
    expect(made.status).toBe("created");
    if (made.status !== "created") return;
    expect(made.space.id).toMatch(UUID_V4);
    expect(made.space.name).toBe("Work");

    const list = await listSpaces();
    if (list.status !== "ok") throw new Error("the list could not be read");
    expect(list.live.map((space) => space.name)).toEqual([DEFAULT_SPACE_NAME, "Work"]);
    expect(list.deleted).toEqual([]);
  });

  it("refuses a name that is only whitespace, and writes nothing", async () => {
    await started();
    const before = await readSpaces();
    const made = await createSpace("   ");
    expect(made).toEqual({ status: "refused", reason: "A space needs a name." });
    expect(await readSpaces()).toEqual(before);
  });

  it("keeps both spaces when two tabs create one at the same moment", async () => {
    await started();
    const [a, b] = await Promise.all([createSpace("One"), createSpace("Two")]);
    expect(a.status).toBe("created");
    expect(b.status).toBe("created");
    const record = await readSpaces();
    if (record.status !== "ok") throw new Error("the index went missing");
    expect(record.index.spaces.map((space) => space.name).sort()).toEqual([DEFAULT_SPACE_NAME, "One", "Two"]);
  });

  it("refuses on a device that has no list of spaces yet, rather than inventing one", async () => {
    // A device with no index has not finished starting. Making one here would skip the migration that
    // moves an existing notebook, so the operation refuses and says to reload.
    const made = await createSpace("Work");
    expect(made.status).toBe("refused");
    if (made.status === "refused") expect(made.reason).toMatch(/no list of spaces yet/);
  });
});

describe("renaming a space", () => {
  it("changes the name and nothing else", async () => {
    const first = await started();
    const made = await createSpace("Work");
    if (made.status !== "created") throw new Error("the space was not made");

    const renamed = await renameSpace(made.space.id, "  Client   work ");
    expect(renamed.status).toBe("renamed");
    if (renamed.status !== "renamed") return;
    expect(renamed.space).toEqual({ ...made.space, name: "Client work" });

    const list = await listSpaces();
    if (list.status !== "ok") throw new Error("the list could not be read");
    expect(list.live.map((space) => space.name)).toEqual([first.name, "Client work"]);
  });

  it("refuses an empty name and an id this device does not have", async () => {
    const first = await started();
    expect(await renameSpace(first.id, "  ")).toEqual({ status: "refused", reason: "A space needs a name." });
    const unknown = await renameSpace("11111111-2222-4333-8444-555555555555", "Work");
    expect(unknown.status).toBe("refused");
    if (unknown.status === "refused") expect(unknown.reason).toMatch(/not on this device/);
  });

  it("keeps a deleted space deleted", async () => {
    await started();
    const made = await createSpace("Work");
    if (made.status !== "created") throw new Error("the space was not made");
    await createSpace("Later");
    await deleteSpace(made.space.id);
    const renamed = await renameSpace(made.space.id, "Archive");
    expect(renamed.status).toBe("renamed");
    if (renamed.status !== "renamed") return;
    expect(renamed.space.name).toBe("Archive");
    expect(renamed.space.deletedAt).toBeGreaterThan(0);
  });
});

describe("deleting a space", () => {
  it("stamps the index and leaves the notebook byte for byte where it was", async () => {
    const first = await started();
    const made = await createSpace("Work");
    if (made.status !== "created") throw new Error("the space was not made");
    const notes = [noteIn("note0001", "Kept")];
    await store(made.space.id, notes, ["Work"]);

    const deleted = await deleteSpace(made.space.id, 1234);
    expect(deleted.status).toBe("deleted");
    if (deleted.status !== "deleted") return;
    expect(deleted.space.deletedAt).toBe(1234);
    expect(deleted.switched).toBe(false);

    // The record is untouched: a delete that rewrote it would be a delete that could lose a note.
    expect(await readDoc<Workspace>(workspaceKey(made.space.id))).toEqual({ notes, folders: ["Work"] });
    const list = await listSpaces();
    if (list.status !== "ok") throw new Error("the list could not be read");
    expect(list.live.map((space) => space.id)).toEqual([first.id]);
    expect(list.deleted.map((space) => space.id)).toEqual([made.space.id]);
  });

  it("refuses the last live space, because there always has to be one", async () => {
    const first = await started();
    const refused = await deleteSpace(first.id);
    expect(refused.status).toBe("refused");
    if (refused.status === "refused") expect(refused.reason).toMatch(/only space/);
    const list = await listSpaces();
    if (list.status !== "ok") throw new Error("the list could not be read");
    expect(list.live).toHaveLength(1);
  });

  it("moves the pointer to another space when the one being deleted was open", async () => {
    const first = await started();
    const made = await createSpace("Work");
    if (made.status !== "created") throw new Error("the space was not made");
    expect(await rememberSpace(first.id)).toBe(true);

    const deleted = await deleteSpace(first.id, 99);
    expect(deleted.status).toBe("deleted");
    if (deleted.status !== "deleted") return;
    expect(deleted.switched).toBe(true);
    expect(deleted.currentSpaceId).toBe(made.space.id);
    expect((await readSettings()).settings.currentSpaceId).toBe(made.space.id);
  });

  it("is one delete when it is asked for twice, with the stamp it already had", async () => {
    await started();
    const made = await createSpace("Work");
    if (made.status !== "created") throw new Error("the space was not made");
    await createSpace("Another");
    const once = await deleteSpace(made.space.id, 10);
    const twice = await deleteSpace(made.space.id, 20);
    expect(once.status).toBe("deleted");
    expect(twice.status).toBe("deleted");
    if (twice.status !== "deleted") return;
    expect(twice.space.deletedAt).toBe(10);
    expect(twice.switched).toBe(false);
  });
});

describe("restoring a space", () => {
  it("clears the stamp and the notebook is exactly what it was", async () => {
    await started();
    const made = await createSpace("Work");
    if (made.status !== "created") throw new Error("the space was not made");
    const notes = [noteIn("note0001", "Kept", "body"), noteIn("note0002", "Gone", "x", { deletedAt: 4 })];
    await store(made.space.id, notes, ["Work"]);
    await createSpace("Another");
    await deleteSpace(made.space.id);

    const restored = await restoreSpace(made.space.id);
    expect(restored.status).toBe("restored");
    if (restored.status !== "restored") return;
    expect(restored.space.deletedAt).toBeUndefined();
    expect(await readDoc<Workspace>(workspaceKey(made.space.id))).toEqual({ notes, folders: ["Work"] });
  });

  it("refuses an id this device does not have", async () => {
    await started();
    const unknown = await restoreSpace("11111111-2222-4333-8444-555555555555");
    expect(unknown.status).toBe("refused");
  });
});

describe("switching spaces", () => {
  it("loads the other notebook and remembers it, without touching either record", async () => {
    const first = await started();
    const made = await createSpace("Work");
    if (made.status !== "created") throw new Error("the space was not made");
    const firstNotes = [noteIn("note0001", "Home note")];
    const workNotes = [noteIn("note0002", "Work note")];
    await store(first.id, firstNotes);
    await store(made.space.id, workNotes, ["Work"]);

    const switched = await switchSpace(made.space.id);
    expect(switched.status).toBe("switched");
    if (switched.status !== "switched") return;
    expect(switched.notes).toEqual(workNotes);
    expect(switched.folders).toEqual(["Work"]);
    expect(switched.remembered).toBe(true);
    expect((await readSettings()).settings.currentSpaceId).toBe(made.space.id);

    // Nothing was copied or moved: both records still hold exactly what they held.
    expect(await readDoc<Workspace>(workspaceKey(first.id))).toEqual({ notes: firstNotes, folders: [] });
    expect(await readDoc<Workspace>(workspaceKey(made.space.id))).toEqual({ notes: workNotes, folders: ["Work"] });
  });

  it("opens a space that has no record yet as an empty notebook, not an error", async () => {
    await started();
    const made = await createSpace("Empty");
    if (made.status !== "created") throw new Error("the space was not made");
    const switched = await switchSpace(made.space.id);
    expect(switched.status).toBe("switched");
    if (switched.status !== "switched") return;
    expect(switched.notes).toEqual([]);
    expect(switched.folders).toEqual([]);
  });

  it("refuses a deleted space and an id it does not have", async () => {
    await started();
    const made = await createSpace("Work");
    if (made.status !== "created") throw new Error("the space was not made");
    await createSpace("Another");
    await deleteSpace(made.space.id);
    const deleted = await switchSpace(made.space.id);
    expect(deleted.status).toBe("refused");
    if (deleted.status === "refused") expect(deleted.reason).toMatch(/deleted list/);
    expect((await switchSpace("11111111-2222-4333-8444-555555555555")).status).toBe("refused");
  });

  it("reports what the load had to repair instead of quietly shortening a note", async () => {
    await started();
    const made = await createSpace("Work");
    if (made.status !== "created") throw new Error("the space was not made");
    // A stored note with no title cannot be created, but it is not a reason to drop the note either.
    await writeDoc(workspaceKey(made.space.id), { notes: [{ id: "note0003", title: "", content: "kept", created: 1, updated: 1 }], folders: [] });
    const switched = await switchSpace(made.space.id);
    expect(switched.status).toBe("switched");
    if (switched.status !== "switched") return;
    expect(switched.notes).toHaveLength(1);
    expect(switched.repairs.titles).toBeGreaterThan(0);
  });
});

describe("the space a start should open", () => {
  it("opens the remembered space", async () => {
    const first = await started();
    const made = await createSpace("Work");
    if (made.status !== "created") throw new Error("the space was not made");
    await store(made.space.id, [noteIn("note0009", "Work note")]);
    await rememberSpace(made.space.id);

    const current = await openCurrentSpace();
    expect(current.status).toBe("ready");
    if (current.status !== "ready") return;
    expect(current.space.id).toBe(made.space.id);
    expect(current.notes.map((note) => note.title)).toEqual(["Work note"]);
    expect(current.index.spaces.map((space) => space.id)).toEqual([first.id, made.space.id]);
  });

  it("falls back to the first live space when the pointer names one that is gone", async () => {
    const first = await started();
    const made = await createSpace("Work");
    if (made.status !== "created") throw new Error("the space was not made");
    await createSpace("Another");
    await rememberSpace(made.space.id);
    await deleteSpace(made.space.id);
    // Another tab deleted the space this one had open: the pointer still names it, and the next start has
    // to open a notebook rather than refuse one.
    await rememberSpace(made.space.id);

    const current = await openCurrentSpace();
    expect(current.status).toBe("ready");
    if (current.status !== "ready") return;
    expect(current.space.id).toBe(first.id);
    // The stale pointer is a preference, not a reason to refuse a notebook.
    expect((await readSettings()).settings.currentSpaceId).toBe(made.space.id);
  });

  it("falls back to the first live space for an id this device never had", async () => {
    const first = await started();
    await rememberSpace("11111111-2222-4333-8444-555555555555");
    const current = await openCurrentSpace();
    expect(current.status).toBe("ready");
    if (current.status !== "ready") return;
    expect(current.space.id).toBe(first.id);
  });
});

describe("one space cannot see another", () => {
  it("scopes search, tags, the trash and title resolution to the notebook that is loaded", async () => {
    const first = await started();
    const made = await createSpace("Work");
    if (made.status !== "created") throw new Error("the space was not made");
    // The same title and the same note id in both spaces: the two notebooks are separate containers, and
    // nothing may resolve across them.
    await store(first.id, [
      noteIn("shared01", "Ideas", "# Ideas\n\nhome #home"),
      noteIn("home0001", "Home only", "home body #home"),
      noteIn("trash001", "Trashed here", "gone", { deletedAt: 5 }),
    ]);
    await store(made.space.id, [
      noteIn("shared01", "Ideas", "# Ideas\n\nwork #work"),
      noteIn("work0001", "Work only", "work body #work"),
    ]);

    const home = await loadSpace(first.id);
    const work = await loadSpace(made.space.id);
    if (home.status !== "loaded" || work.status !== "loaded") throw new Error("a space did not load");

    expect(runSearch(home.notes, "work").map((note) => note.id)).toEqual([]);
    expect(runSearch(work.notes, "home").map((note) => note.id)).toEqual([]);
    expect(runSearch(home.notes, "body").map((note) => note.id).sort()).toEqual(["home0001"]);
    expect(runSearch(work.notes, "body").map((note) => note.id).sort()).toEqual(["work0001"]);

    expect(tagCounts(home.notes).map((tag) => tag.tag)).toEqual(["home"]);
    expect(tagCounts(work.notes).map((tag) => tag.tag)).toEqual(["work"]);

    expect(trashedNotes(home.notes).map((note) => note.id)).toEqual(["trash001"]);
    expect(trashedNotes(work.notes)).toEqual([]);

    // A title resolves inside its own space, to that space's note.
    expect(findByTitle(home.notes, "Ideas")?.content).toContain("home");
    expect(findByTitle(work.notes, "Ideas")?.content).toContain("work");
  });

  it("renders a link and an embed to another space's note as missing", async () => {
    const first = await started();
    const made = await createSpace("Work");
    if (made.status !== "created") throw new Error("the space was not made");
    await store(first.id, [noteIn("home0001", "Home only", "home body")]);
    await store(made.space.id, [noteIn("work0001", "Work only", "work body"), noteIn("work0002", "Shared", "work shared")]);
    await store(first.id, [noteIn("home0001", "Home only", "home body"), noteIn("home0002", "Shared", "home shared")]);

    const home = await loadSpace(first.id);
    if (home.status !== "loaded") throw new Error("the space did not load");

    const html = renderMarkdown("See [[Work only]] and ![[Work only]] and [[Shared]]", home.notes);
    // A link across spaces is drawn exactly like a link to a note nobody has written: missing.
    expect(html).toContain('class="wikilink missing"');
    expect(html).toContain("embed-missing");
    // And a title that exists in both resolves to this space's note, never the other one's.
    expect(html).toContain('data-wiki="Shared"');
    expect(html).not.toContain("work shared");
  });

  it("keeps bookmarks in their own space, because a bookmark is a note in a folder", async () => {
    // The Bookmarks pane is `live.filter((note) => note.folder === "Bookmarks")` over the loaded notebook,
    // and "Save a link" makes a note in that folder whose content starts with the URL. It keeps no list of
    // its own, so the isolation is the note array's: a link saved in one space is not in the other's list.
    const first = await started();
    const made = await createSpace("Work");
    if (made.status !== "created") throw new Error("the space was not made");
    await store(first.id, [
      noteIn("homebm01", "Reading list", "https://example.com/home", { folder: "Bookmarks" }),
      noteIn("home0001", "Home only", "home body", { folder: "Personal" }),
    ]);
    await store(made.space.id, [
      noteIn("workbm01", "Work reading", "https://example.com/work", { folder: "Bookmarks" }),
      noteIn("work0001", "Work only", "work body", { folder: "Work stuff" }),
    ]);

    const home = await loadSpace(first.id);
    const work = await loadSpace(made.space.id);
    if (home.status !== "loaded" || work.status !== "loaded") throw new Error("a space did not load");

    const bookmarksOf = (notes: Note[]) => notes.filter((note) => note.folder === "Bookmarks").map((note) => note.id);
    expect(bookmarksOf(home.notes)).toEqual(["homebm01"]);
    expect(bookmarksOf(work.notes)).toEqual(["workbm01"]);
    // The app's folder list is the space's stored folders plus the folders its own notes name
    // (`allFolders` in components/App.tsx), so the pane and the tree agree and neither can list the
    // other space's folders.
    const foldersOf = (notes: Note[], folders: string[]) =>
      Array.from(new Set([...folders, ...notes.map((note) => note.folder).filter(Boolean)])).sort();
    expect(foldersOf(home.notes, home.folders)).toEqual(["Bookmarks", "Personal"]);
    expect(foldersOf(work.notes, work.folders)).toEqual(["Bookmarks", "Work stuff"]);
    // And the link a bookmark points at is that note's content, so it cannot cross either.
    expect(home.notes.find((note) => note.id === "homebm01")?.content).not.toContain("example.com/work");
  });
});

describe("the mirror an older build reads", () => {
  it("opens on the notebook, not on an empty page, after the migration", async () => {
    // A build without spaces reads `workspace` and nothing else. Deleting that record once the notebook was
    // in a space left it opening on an empty page while every note sat under a key it never looks at.
    const before = legacyNotebook();
    await writeDoc(WORKSPACE_KEY, before);
    await ensureSpaces();

    const olderBuild = await readDoc<Workspace>(WORKSPACE_KEY);
    expect(olderBuild?.notes.map((n) => n.title)).toEqual(["First", "Second"]);
    expect(olderBuild?.folders).toEqual(["Work"]);
    // Marked, so the next start can tell a mirror from a notebook an older build wrote.
    expect((olderBuild as MirrorRecord | null)?.mirror).toBe(true);
  });

  it("follows the space that is open, so it never shows the notebook the person left", async () => {
    const home = await started();
    const made = await createSpace("Work");
    if (made.status !== "created") throw new Error("the space was not made");
    await store(home.id, [noteIn("home0001", "Home only", "home")]);
    await store(made.space.id, [noteIn("work0001", "Work only", "work")]);

    await switchSpace(made.space.id);
    expect((await readDoc<Workspace>(WORKSPACE_KEY))?.notes.map((n) => n.title)).toEqual(["Work only"]);

    await switchSpace(home.id);
    expect((await readDoc<Workspace>(WORKSPACE_KEY))?.notes.map((n) => n.title)).toEqual(["Home only"]);
  });

  it("is written ten seconds after the last save, not on every save", async () => {
    // A notebook of a few thousand notes is megabytes; writing it twice on every keystroke burst is a cost
    // paid on every save for a view only an older build reads. The record is written now, the mirror after
    // the burst.
    const home = await started();
    const next = [noteIn("note0005", "Saved", "saved body")];
    await saveSpaceNotes(home.id, { notes: next, folders: ["Work"] }, 25);

    // The record gained a revision counter (docs/SPACES_DATA_CONTRACT.md section 11); its notes and folders are what this asserts.
    expect(await readDoc<Workspace>(workspaceKey(home.id))).toMatchObject({ notes: next, folders: ["Work"] });
    expect(await readDoc<MirrorRecord>(WORKSPACE_KEY), "nothing is written to the mirror on the save itself").toBeNull();

    await wait(120);
    expect(await readDoc<MirrorRecord>(WORKSPACE_KEY)).toEqual({ notes: next, folders: ["Work"], mirror: true });
  });

  it("restarts its clock on a second save, so a burst writes the mirror once and with the last text", async () => {
    const home = await started();
    await saveSpaceNotes(home.id, { notes: [noteIn("note0005", "First save", "one")], folders: [] }, 80);
    await wait(30);
    await saveSpaceNotes(home.id, { notes: [noteIn("note0005", "Second save", "two")], folders: [] }, 80);

    await wait(60);
    expect(await readDoc<MirrorRecord>(WORKSPACE_KEY), "the first save's clock does not write a stale notebook").toBeNull();

    await wait(120);
    expect((await readDoc<MirrorRecord>(WORKSPACE_KEY))?.notes.map((n) => n.title)).toEqual(["Second save"]);
  });

  it("is written now on pagehide, so a tab closed inside the ten seconds leaves the notebook behind", async () => {
    const home = await started();
    const win = new EventTarget();
    const doc = Object.assign(new EventTarget(), { visibilityState: "visible" });
    const uninstall = mirrorOnHide({ win, doc });
    await saveSpaceNotes(home.id, { notes: [noteIn("note0005", "Saved", "body")], folders: [] }, 5_000);

    win.dispatchEvent(new Event("pagehide"));
    await wait(50);
    expect((await readDoc<MirrorRecord>(WORKSPACE_KEY))?.notes.map((n) => n.title)).toEqual(["Saved"]);

    // The pending timer is gone with it: nothing is written twice, and the wait does not resurrect it.
    await wait(80);
    expect((await readDoc<MirrorRecord>(WORKSPACE_KEY))?.notes.map((n) => n.title)).toEqual(["Saved"]);
    uninstall();
  });

  it("is written when the page turns hidden, and not when it comes back", async () => {
    const home = await started();
    const win = new EventTarget();
    const doc = Object.assign(new EventTarget(), { visibilityState: "hidden" });
    const uninstall = mirrorOnHide({ win, doc });
    await saveSpaceNotes(home.id, { notes: [noteIn("note0005", "Saved", "body")], folders: [] }, 5_000);

    doc.visibilityState = "visible";
    doc.dispatchEvent(new Event("visibilitychange"));
    await wait(50);
    expect(await readDoc<MirrorRecord>(WORKSPACE_KEY), "becoming visible is not a reason to write").toBeNull();

    doc.visibilityState = "hidden";
    doc.dispatchEvent(new Event("visibilitychange"));
    await wait(50);
    expect((await readDoc<MirrorRecord>(WORKSPACE_KEY))?.notes.map((n) => n.title)).toEqual(["Saved"]);
    uninstall();
  });

  it("drops a mirror that belongs to the space being left, instead of writing it over the new one", async () => {
    // A save schedules a write for the space that was open. Switching before it fires must not put that
    // notebook over the mirror of the space the person is now looking at.
    const home = await started();
    const made = await createSpace("Work");
    if (made.status !== "created") throw new Error("the space was not made");
    await store(home.id, [noteIn("home0001", "Home only", "home")]);
    await store(made.space.id, [noteIn("work0001", "Work only", "work")]);

    await saveSpaceNotes(home.id, { notes: [noteIn("home0001", "Home only", "edited")], folders: [] }, 40);
    await switchSpace(made.space.id);
    await wait(120);

    expect((await readDoc<MirrorRecord>(WORKSPACE_KEY))?.notes.map((n) => n.title)).toEqual(["Work only"]);
  });

  it("is left alone by a start that finds one, even if it is a little behind", async () => {
    // The documented behaviour: a start does not compare the mirror with the notebook, because comparing
    // means reading the whole notebook on every boot. A mirror up to one debounce behind stays behind until
    // the next save's debounce, a switch or a pagehide brings it forward.
    const home = await started();
    await writeMirror([noteIn("note0001", "Old mirror", "old")], []);
    await store(home.id, [noteIn("note0002", "Newer notebook", "new")]);

    const result = await ensureSpaces();
    expect(result.status).toBe("ready");
    expect((await readDoc<MirrorRecord>(WORKSPACE_KEY))?.notes.map((n) => n.title), "the boot does not rewrite it").toEqual(["Old mirror"]);

    await mirrorCurrentSpace();
    expect((await readDoc<MirrorRecord>(WORKSPACE_KEY))?.notes.map((n) => n.title)).toEqual(["Newer notebook"]);
  });

  it("is never migrated again, so a start cannot turn the mirror into a second space", async () => {
    await writeDoc(WORKSPACE_KEY, legacyNotebook());
    await ensureSpaces();
    const second = await ensureSpaces();
    expect(second.migrated).toBe(false);
    expect(second.recovered).toEqual([]);
    const record = await readSpaces();
    if (record.status !== "ok") throw new Error("the index went missing");
    expect(record.index.spaces).toHaveLength(1);
    expect((await docKeys()).filter((k) => k.startsWith("workspace:"))).toHaveLength(1);
  });

  it("leaves a record an older build wrote unmarked, so it is still migrated rather than mistaken for a mirror", async () => {
    // The marker is the whole difference between "the record this build keeps in step" and "a notebook an
    // older build wrote". Without it the record is a real notebook, and the migration treats it as one.
    await writeMirror([noteIn("note0007", "Mirrored", "mirrored")], []);
    expect((await readDoc<MirrorRecord>(WORKSPACE_KEY))?.mirror).toBe(true);

    // An older build writing the record again drops the marker, and that record is a notebook.
    await writeDoc(WORKSPACE_KEY, { notes: [noteIn("note0008", "From the old build", "old")], folders: [] });
    const result = await ensureSpaces();
    expect(result.status, "an unmarked record migrates exactly as it always did").toBe("ready");
    expect(result.migrated).toBe(true);
    const record = await readSpaces();
    if (record.status !== "ok") throw new Error("the index was not written");
    expect((await readDoc<Workspace>(workspaceKey(record.index.spaces[0].id)))?.notes.map((n) => n.title)).toEqual(["From the old build"]);
  });
});
