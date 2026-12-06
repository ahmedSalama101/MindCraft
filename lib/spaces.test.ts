import { beforeEach, describe, expect, it } from "vitest";
import { DOCS, SPACES_KEY, WORKSPACE_KEY, clearDocs, docKeys, readDoc, setStoreUnreadable, writeDoc } from "./store";
import type { Workspace } from "./store";
import {
  DEFAULT_SPACE_NAME,
  RECOVERED_SPACE_NAME,
  SPACES_SCHEMA_VERSION,
  ensureSpaces,
  liveSpaces,
  newSpaceId,
  readSpaces,
  resolveSpaceId,
  validateSpaces,
  workspaceKey,
  writeSpaces,
} from "./spaces";
import type { SpacesIndex } from "./spaces";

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
  setStoreUnreadable(false);
  await clearDocs();
});

describe("a device that has never had spaces", () => {
  it("moves the notebook into the default space and leaves no second copy", async () => {
    // The migration's whole promise: the bytes are in the new place, they are the same bytes, and the old
    // place is empty. A copy that stays behind is a second notebook that drifts from the first.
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

    expect(await readDoc<Workspace>(WORKSPACE_KEY)).toBeNull();
    expect(await docKeys()).not.toContain(WORKSPACE_KEY);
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
    expect(await readDoc<Workspace>(WORKSPACE_KEY)).toBeNull();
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
    expect(await readDoc<Workspace>(WORKSPACE_KEY)).toBeNull();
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
    expect(await readDoc<Workspace>(WORKSPACE_KEY)).toBeNull();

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
    expect(await readDoc<Workspace>(WORKSPACE_KEY)).toBeNull();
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
