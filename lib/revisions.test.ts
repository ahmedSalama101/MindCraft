import { beforeEach, describe, expect, it } from "vitest";
import type { Note } from "./notes";
import { MAX_REVISIONS, allRevisions, clearRevisions, importRevisions, pushRevision, readRevisions, recordRevision, revisionToNote, sanitizeRevisions, snapshotOf, type Revision } from "./revisions";
import { clearDocs, writeDoc } from "./store";

const mk = (over: Partial<Note> = {}): Note => ({ id: "a1", title: "Ideas", folder: "", content: "v1", created: 1, updated: 1, ...over });

beforeEach(async () => {
  await clearDocs();
});

describe("the revision list", () => {
  it("keeps the newest snapshot last", () => {
    let revs = pushRevision([], snapshotOf(mk({ content: "a" }), 1));
    revs = pushRevision(revs, snapshotOf(mk({ content: "b" }), 2));
    expect(revs.map((r) => r.content)).toEqual(["a", "b"]);
  });

  it("does not append the same snapshot twice", () => {
    const revs = pushRevision(pushRevision([], snapshotOf(mk(), 1)), snapshotOf(mk(), 2));
    expect(revs).toHaveLength(1);
    expect(revs[0].at).toBe(2);
  });

  it("drops the oldest version when the cap is reached", () => {
    let revs = pushRevision([], snapshotOf(mk({ content: "0" }), 0));
    for (let i = 1; i <= MAX_REVISIONS + 5; i++) revs = pushRevision(revs, snapshotOf(mk({ content: String(i) }), i));
    expect(revs).toHaveLength(MAX_REVISIONS);
    expect(revs[0].content).toBe("6");
    expect(revs[revs.length - 1].content).toBe(String(MAX_REVISIONS + 5));
  });
});

describe("the cap itself", () => {
  it("stays at exactly the cap when it is full", () => {
    let revs: Revision[] = [];
    for (let i = 0; i < MAX_REVISIONS; i++) revs = pushRevision(revs, snapshotOf(mk({ content: String(i) }), i));
    expect(revs).toHaveLength(MAX_REVISIONS);
    expect(revs[0].content).toBe("0");
  });

  it("drops only the oldest when one more arrives at the cap", () => {
    let revs: Revision[] = [];
    for (let i = 0; i < MAX_REVISIONS; i++) revs = pushRevision(revs, snapshotOf(mk({ content: String(i) }), i));
    const after = pushRevision(revs, snapshotOf(mk({ content: "newest" }), 999));
    expect(after).toHaveLength(MAX_REVISIONS);
    expect(after[0].content).toBe("1");
    expect(after[after.length - 1].content).toBe("newest");
  });

  it("honours a cap of one", () => {
    let revs = pushRevision([], snapshotOf(mk({ content: "a" }), 1), 1);
    revs = pushRevision(revs, snapshotOf(mk({ content: "b" }), 2), 1);
    expect(revs.map((r) => r.content)).toEqual(["b"]);
  });

  it("still restores the oldest version that survived at the cap", async () => {
    for (let i = 0; i < MAX_REVISIONS + 5; i++) await recordRevision(mk({ content: `session ${i}` }), i + 1);
    const revs = await readRevisions("a1");
    expect(revs).toHaveLength(MAX_REVISIONS);
    expect(revs[0].content).toBe("session 5");
    expect(revisionToNote(mk({ content: "now" }), revs[0]).content).toBe("session 5");
  });
});

describe("recording versions on the device", () => {
  it("reads back what it recorded, for that note only", async () => {
    await recordRevision(mk({ id: "a1", content: "a-one" }), 10);
    await recordRevision(mk({ id: "b2", title: "Other", content: "b-one" }), 11);
    expect((await readRevisions("a1")).map((r) => r.content)).toEqual(["a-one"]);
    expect((await readRevisions("b2")).map((r) => r.content)).toEqual(["b-one"]);
  });

  it("returns nothing for a note that has no history", async () => {
    expect(await readRevisions("never")).toEqual([]);
  });

  it("records one version per editing session", async () => {
    const note = mk({ content: "start" });
    await recordRevision(note, 1);
    await recordRevision({ ...note, content: "second session" }, 2);
    await recordRevision({ ...note, content: "third session" }, 3);
    expect((await readRevisions("a1")).map((r) => r.content)).toEqual(["start", "second session", "third session"]);
  });

  it("holds ten versions after ten edits", async () => {
    for (let i = 0; i < 10; i++) await recordRevision(mk({ content: `draft ${i}` }), i + 1);
    expect(await readRevisions("a1")).toHaveLength(10);
  });

  it("forgets a note's history when the note is deleted for good", async () => {
    await recordRevision(mk(), 1);
    await clearRevisions("a1");
    expect(await readRevisions("a1")).toEqual([]);
  });
});

describe("restoring a version", () => {
  it("brings back the text, title and folder of that version", () => {
    const note = mk({ content: "current", title: "Now", folder: "Work" });
    const back = revisionToNote(note, { at: 5, content: "old text", title: "Then", folder: "Archive" }, 99);
    expect(back.content).toBe("old text");
    expect(back.title).toBe("Then");
    expect(back.folder).toBe("Archive");
    expect(back.id).toBe("a1");
    expect(back.updated).toBe(99);
  });

  it("is itself undoable: the state it replaced is still in the history", async () => {
    const before = mk({ content: "before restore" });
    await recordRevision(before, 1);
    await recordRevision({ ...before, content: "edited" }, 2);
    await recordRevision({ ...before, content: "edited" }, 3);
    const revs = await readRevisions("a1");
    expect(revs.map((r) => r.content)).toEqual(["before restore", "edited"]);
    expect(revisionToNote(mk({ content: "edited" }), revs[0]).content).toBe("before restore");
  });
});

describe("records that are not usable", () => {
  it("drops a version with a missing title or folder instead of restoring undefined into a note", async () => {
    await writeDoc("revisions:a1", { schemaVersion: 1, noteId: "a1", revisions: [
      { at: 1, title: "ok", content: "c", folder: "" },
      { at: 2, content: "no title", folder: "" },
      { at: 3, title: "no folder", content: "c" },
      { at: "x", title: "bad at", content: "c", folder: "" },
      null,
    ] });
    const revs = await readRevisions("a1");
    expect(revs).toEqual([{ at: 1, title: "ok", content: "c", folder: "" }]);
  });

  it("validates the map that arrives in a backup file", () => {
    const clean = sanitizeRevisions({
      aaaa1111: [{ at: 1, title: "t", content: "c", folder: "f" }, { at: 2, title: "t" }],
      "not a valid id!": [{ at: 1, title: "t", content: "c", folder: "f" }],
      bbbb2222: "nonsense",
    });
    expect(Object.keys(clean)).toEqual(["aaaa1111"]);
    expect(clean.aaaa1111).toHaveLength(1);
    expect(sanitizeRevisions(null)).toEqual({});
  });
});

describe("history in a backup", () => {
  it("collects and re-imports without duplicating what is already there", async () => {
    await recordRevision(mk({ id: "a1", content: "first" }), 1);
    const map = await allRevisions(["a1", "missing"]);
    expect(Object.keys(map)).toEqual(["a1"]);

    await clearDocs();
    expect(await readRevisions("a1")).toEqual([]);
    expect(await importRevisions(map)).toBe(1);
    expect((await readRevisions("a1")).map((r) => r.content)).toEqual(["first"]);

    expect(await importRevisions(map)).toBe(0);
    expect(await readRevisions("a1")).toHaveLength(1);
  });
});

describe("two edits recorded at the same moment", () => {
  it("keeps both versions instead of letting the second read overwrite the first", async () => {
    await Promise.all([
      recordRevision(mk({ content: "from one tab" }), 10),
      recordRevision(mk({ content: "from another tab" }), 11),
    ]);
    const list = await readRevisions("a1");
    expect(list.map((r) => r.content).sort()).toEqual(["from another tab", "from one tab"]);
  });

  it("keeps a version an import brings in beside the one recorded here", async () => {
    await recordRevision(mk({ content: "mine" }), 10);
    await Promise.all([
      importRevisions({ a1: [{ at: 5, title: "Ideas", content: "from a backup", folder: "" }] }),
      recordRevision(mk({ content: "mine again" }), 12),
    ]);
    const list = await readRevisions("a1");
    expect(list.map((r) => r.content)).toContain("from a backup");
    expect(list.map((r) => r.content)).toContain("mine again");
  });
});
