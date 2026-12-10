import { describe, expect, it } from "vitest";
import { activeNotes, sanitizeNotes, trashedNotes, type Note } from "./notes";
import { linkTargets } from "./links";
import { confirmEmptyTrash, emptyTrash, emptyTrashWithHistory, isTrashed, restoreNote, softDelete } from "./trash";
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
    expect(softDelete(notes, "nope", 5)).toEqual(notes);
  });
});

describe("restoring a note", () => {
  const deleted = softDelete([mk({ content: "keep #work and [[Reading list]]", folder: "Work/Ideas" })], "a1", 1000);

  it("returns the note to its folder with its content intact", () => {
    const [back] = restoreNote(deleted, "a1").notes;
    expect(back.folder).toBe("Work/Ideas");
    expect(back.content).toBe("keep #work and [[Reading list]]");
    expect(back.deletedAt).toBeUndefined();
  });

  it("keeps the note's own updated time, so a restore is not an edit", () => {
    const [back] = restoreNote([mk({ created: 42, updated: 43, deletedAt: 50 })], "a1").notes;
    expect(back.updated, "the restore must not restamp the note as edited now").toBe(43);
  });

  it("brings back the tags and links that the text carries", () => {
    const [back] = restoreNote(deleted, "a1").notes;
    expect(tagsIn(back.content)).toEqual(["work"]);
    expect(linkTargets(back.content)).toEqual(["Reading list"]);
  });

  it("is a no-op on a note that was not deleted", () => {
    const live = [mk()];
    expect(restoreNote(live, "a1").notes).toEqual(live);
  });

  it("keeps the original created time, so the note is not a new note", () => {
    const [back] = restoreNote([mk({ created: 42, updated: 43, deletedAt: 50 })], "a1").notes;
    expect(back.created).toBe(42);
  });
});

describe("removing rows for good", () => {
  const mixed = [mk({ id: "a1" }), mk({ id: "b2", deletedAt: 10 }), mk({ id: "c3", deletedAt: 11 })];

  it("emptying the trash keeps every live note", () => {
    expect(emptyTrash(mixed).map((n) => n.id)).toEqual(["a1"]);
  });
});

describe("restoring keeps every field", () => {
  const original: Note = {
    id: "abc12345",
    title: "مشروع جديد",
    folder: "Work/عميل",
    content: "# عنوان\n\n- [ ] مهمة\n\n| a | b |\n|---|---|\n| 1 | 2 |\n\n[[Ideas|أفكار]]\n\n#work\n",
    created: 111,
    updated: 222,
  };

  it("returns the whole note, with nothing lost and nothing duplicated", () => {
    const other = mk({ id: "bbbb2222", title: "Other", content: "other" });
    const trashed = softDelete([original, other], original.id, 500);
    expect(trashed).toHaveLength(2);
    const back = restoreNote(trashed, original.id).notes;
    expect(back).toHaveLength(2);
    expect(new Set(back.map((n) => n.id)).size).toBe(2);
    const restored = back.find((n) => n.id === original.id)!;
    expect(restored.title).toBe(original.title);
    expect(restored.folder).toBe(original.folder);
    expect(restored.content).toBe(original.content);
    expect(restored.created).toBe(original.created);
    expect(restored.deletedAt).toBeUndefined();
    expect(back.filter((n) => n.id === "bbbb2222")).toEqual([other]);
  });

  it("keeps the exact bytes of the text through a storage round trip", () => {
    const stored = { id: "abc12345", title: "خطة", folder: "عمل", content: "# خطة\n\nسطر عربي و english\n\n- [x] تم\n", created: 5, updated: 6 };
    const loaded = sanitizeNotes([stored]);
    const back = restoreNote(sanitizeNotes(softDelete(loaded, "abc12345", 10)), "abc12345").notes;
    expect(back).toHaveLength(1);
    expect(back[0].content).toBe(stored.content);
    expect(back[0].title).toBe(stored.title);
    expect(back[0].folder).toBe(stored.folder);
    expect(back[0].created).toBe(stored.created);
  });
});

describe("a title taken while the note was in the trash", () => {
  it("renames the restored note instead of leaving two notes with one title", () => {
    const notes = [mk({ id: "a1", title: "Ideas", content: "# Ideas\n\nold" })];
    const afterDelete = softDelete(notes, "a1", 10);
    const withReplacement = [...afterDelete, mk({ id: "b2", title: "Ideas", content: "# Ideas\n\nnew" })];
    const outcome = restoreNote(withReplacement, "a1");
    expect(outcome.renamed).toBe(true);
    expect(outcome.title).toBe("Ideas 2");
    const live = outcome.notes.filter((n) => n.deletedAt === undefined);
    expect(live.map((n) => n.title).sort()).toEqual(["Ideas", "Ideas 2"]);
    expect(outcome.notes.find((n) => n.id === "a1")!.content).toBe("# Ideas 2\n\nold");
  });

  it("keeps the title when nothing else took it", () => {
    const outcome = restoreNote(softDelete([mk({ id: "a1", title: "Ideas" })], "a1", 10), "a1");
    expect(outcome.renamed).toBe(false);
    expect(outcome.title).toBe("Ideas");
  });
});

describe("emptying the trash asks twice", () => {
  const answers = (...yes: boolean[]) => {
    let i = 0;
    const asked: string[] = [];
    const ask = (q: string) => { asked.push(q); return yes[i++] ?? false; };
    return { ask, asked };
  };

  it("removes nothing when the first question is answered no", async () => {
    const a = answers(false, true);
    expect(await confirmEmptyTrash(2, a.ask)).toBe(false);
    expect(a.asked).toHaveLength(1);
  });

  it("removes nothing when the second question is answered no", async () => {
    const a = answers(true, false);
    expect(await confirmEmptyTrash(2, a.ask)).toBe(false);
    expect(a.asked).toHaveLength(2);
  });

  it("proceeds only when both are answered yes", async () => {
    const a = answers(true, true);
    expect(await confirmEmptyTrash(2, a.ask)).toBe(true);
    expect(a.asked).toHaveLength(2);
    expect(a.asked[0]).toContain("permanently");
    expect(a.asked[1]).toContain("cannot be undone");
  });

  it("does nothing on an empty trash", async () => {
    const a = answers(true, true);
    expect(await confirmEmptyTrash(0, a.ask)).toBe(false);
    expect(a.asked).toHaveLength(0);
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

describe("emptying the trash", () => {
  const notes = [
    { id: "a1", title: "Keep", folder: "", content: "live", created: 1, updated: 1 },
    { id: "b2", title: "Gone", folder: "", content: "trashed", created: 1, updated: 1, deletedAt: 10 },
    { id: "c3", title: "Also gone", folder: "", content: "trashed too", created: 1, updated: 1, deletedAt: 20 },
  ] as Note[];

  it("writes the rows before any history is touched, and only for the trashed notes", async () => {
    const order: string[] = [];
    const out = await emptyTrashWithHistory(
      notes,
      async (remaining) => { order.push(`write:${remaining.map((n) => n.id).join(",")}`); },
      async (id) => { order.push(`history:${id}`); },
    );
    expect(out).toEqual({ ok: true, removed: 2, historyFailures: 0 });
    expect(order).toEqual(["write:a1", "history:b2", "history:c3"]);
  });

  it("deletes nothing and keeps every history when the rows cannot be written", async () => {
    const cleared: string[] = [];
    const out = await emptyTrashWithHistory(
      notes,
      async () => { throw new Error("quota"); },
      async (id) => { cleared.push(id); },
    );
    expect(out.ok).toBe(false);
    expect(out.removed).toBe(0);
    expect(cleared).toEqual([]);
  });

  it("counts a history it could not delete instead of swallowing it", async () => {
    const cleared: string[] = [];
    const out = await emptyTrashWithHistory(
      notes,
      async () => {},
      async (id) => { if (id === "b2") throw new Error("blocked"); cleared.push(id); },
    );
    expect(out.ok).toBe(true);
    expect(out.historyFailures).toBe(1);
    expect(cleared).toEqual(["c3"]);
  });

  it("does nothing at all when the trash is already empty", async () => {
    let wrote = false;
    const out = await emptyTrashWithHistory([notes[0]], async () => { wrote = true; }, async () => {});
    expect(wrote).toBe(false);
    expect(out).toEqual({ ok: true, removed: 0, historyFailures: 0 });
  });
});
