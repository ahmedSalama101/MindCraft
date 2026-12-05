import { describe, expect, it } from "vitest";
import { activeNotes, extractLinks, sanitizeNotes, trashedNotes, type Note } from "./notes";
import { emptyTrash, isTrashed, purge, restore, softDelete } from "./trash";
import { tagsIn } from "./tags";

const mk = (over: Partial<Note> = {}): Note => ({ id: "a1", title: "Ideas", folder: "", content: "", created: 1, updated: 1, ...over });

describe("deleting a note", () => {
  it("keeps the row and its content instead of removing it", () => {
    const notes = [mk({ content: "# Ideas\n\n- one", folder: "Work/Ideas" })];
    const after = softDelete(notes, "a1", 1000);
    expect(after).toHaveLength(1);
    expect(after[0].content).toBe("# Ideas\n\n- one");
    expect(after[0].folder).toBe("Work/Ideas");
    expect(after[0].deletedAt).toBe(1000);
    expect(isTrashed(after[0])).toBe(true);
  });

  it("leaves the other notes untouched", () => {
    const notes = [mk({ id: "a1" }), mk({ id: "b2", title: "Other" })];
    const after = softDelete(notes, "a1", 5);
    expect(after[1]).toBe(notes[1]);
  });

  it("leaves every note alone when the id is unknown", () => {
    const notes = [mk()];
    expect(purge(notes, "nope")).toEqual(notes);
    expect(softDelete(notes, "nope", 5)).toEqual(notes);
  });
});

describe("restoring a note", () => {
  const deleted = softDelete([mk({ content: "keep #work and [[Reading list]]", folder: "Work/Ideas" })], "a1", 1000);

  it("returns the note to its folder with its content intact", () => {
    const [back] = restore(deleted, "a1", 2000);
    expect(back.folder).toBe("Work/Ideas");
    expect(back.content).toBe("keep #work and [[Reading list]]");
    expect(back.deletedAt).toBeUndefined();
    expect(back.updated).toBe(2000);
  });

  it("brings back the tags and links that the text carries", () => {
    const [back] = restore(deleted, "a1");
    expect(tagsIn(back.content)).toEqual(["work"]);
    expect(extractLinks(back.content)).toEqual(["Reading list"]);
  });

  it("is a no-op on a note that was not deleted", () => {
    const live = [mk()];
    expect(restore(live, "a1", 9)).toEqual(live);
  });

  it("keeps the original created time, so the note is not a new note", () => {
    const [back] = restore([mk({ created: 42, updated: 43, deletedAt: 50 })], "a1", 60);
    expect(back.created).toBe(42);
  });
});

describe("removing rows for good", () => {
  const mixed = [mk({ id: "a1" }), mk({ id: "b2", deletedAt: 10 }), mk({ id: "c3", deletedAt: 11 })];

  it("purge removes only the trashed note", () => {
    const after = purge(mixed, "b2");
    expect(after.map((n) => n.id)).toEqual(["a1", "c3"]);
  });

  it("purge refuses to remove a note that is not in the trash", () => {
    expect(purge(mixed, "a1")).toEqual(mixed);
  });

  it("emptying the trash keeps every live note", () => {
    expect(emptyTrash(mixed).map((n) => n.id)).toEqual(["a1"]);
  });
});

describe("notes written before the trash existed", () => {
  // ids must be 4-32 alphanumerics to survive sanitising, as a real stored note is
  const legacy = [{ id: "aaaa1111", title: "Old", folder: "", content: "text", created: 1, updated: 2 }];

  it("load as live notes with no deletedAt", () => {
    const loaded = sanitizeNotes(legacy);
    expect(loaded[0].deletedAt).toBeUndefined();
    expect(activeNotes(loaded)).toHaveLength(1);
    expect(trashedNotes(loaded)).toHaveLength(0);
  });

  it("keep a stored deletedAt through sanitising", () => {
    const loaded = sanitizeNotes([{ ...legacy[0], deletedAt: 1700 }]);
    expect(loaded[0].deletedAt).toBe(1700);
    expect(trashedNotes(loaded)).toHaveLength(1);
  });

  it("ignore a deletedAt that is not a usable timestamp", () => {
    expect(sanitizeNotes([{ ...legacy[0], deletedAt: "yesterday" }])[0].deletedAt).toBeUndefined();
    expect(sanitizeNotes([{ ...legacy[0], deletedAt: -5 }])[0].deletedAt).toBeUndefined();
    expect(sanitizeNotes([{ ...legacy[0], deletedAt: Number.NaN }])[0].deletedAt).toBeUndefined();
  });

  it("list the most recently deleted note first", () => {
    const list = [mk({ id: "a1", deletedAt: 10 }), mk({ id: "b2", deletedAt: 30 }), mk({ id: "c3", deletedAt: 20 })];
    expect(trashedNotes(list).map((n) => n.id)).toEqual(["b2", "c3", "a1"]);
  });
});
