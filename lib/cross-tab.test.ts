import { beforeEach, describe, expect, it } from "vitest";
import { DOCS, WORKSPACE_KEY, clearDocs, putRecords, readDoc, updateDoc, workspaceKey, writeDoc } from "./store";
import { SPACES_SCHEMA_VERSION, adoptCommitted, flushMirror, forgetBases, loadSpace, newSpaceId, saveSpaceNotes, sameNotebook, writeSpaces } from "./spaces";
import type { MirrorRecord } from "./spaces";
import { conflictCopy, mergeNotebooks, reconcile, sameNote } from "./merge-notes";
import type { Note } from "./notes";
import { resetSettings } from "./settings";

const note = (id: string, title: string, content = `# ${title}\n`, extra: Partial<Note> = {}): Note => ({
  id, title, folder: "", content, created: 1, updated: 1, ...extra,
});

type Record = { notes: Note[]; folders: string[]; rev?: number };

/** A space on the device with these notes, and this tab having read it, which is what opening the app does. */
async function openSpace(notes: Note[], folders: string[] = []) {
  const id = newSpaceId();
  await writeSpaces({ spaces: [{ id, name: "Notes", created: 10 }], schemaVersion: SPACES_SCHEMA_VERSION });
  await writeDoc(workspaceKey(id), { notes, folders });
  const loaded = await loadSpace(id);
  if (loaded.status !== "loaded") throw new Error("the space did not load");
  return { id, notes: loaded.notes, folders: loaded.folders };
}

/** Another tab writing to the device: a whole-record write with the next revision, behind this tab's back. */
async function otherTabWrites(id: string, change: (r: Record) => Record) {
  await updateDoc<Record>(workspaceKey(id), (cur) => {
    const next = change(cur ?? { notes: [], folders: [] });
    return { ...next, rev: (cur?.rev ?? 0) + 1 };
  });
}

const stored = async (id: string) => (await readDoc<Record>(workspaceKey(id)))!;
const titles = (notes: Note[]) => notes.map((n) => n.title);

beforeEach(async () => {
  await clearDocs();
  await resetSettings();
  forgetBases();
});

describe("the merge rule, with no storage in it", () => {
  const base = { notes: [note("noteaaaa", "A"), note("notebbbb", "B")], folders: ["Work"] };

  it("keeps a note the other tab added, and this tab's edit", () => {
    const tab = { notes: [note("noteaaaa", "A", "edited here"), note("notebbbb", "B")], folders: ["Work"] };
    const device = { notes: [...base.notes, note("notecccc", "C")], folders: ["Work"] };
    const out = mergeNotebooks(base, tab, device);
    expect(titles(out.notes)).toEqual(["A", "B", "C"]);
    expect(out.notes[0].content).toBe("edited here");
    expect(out.conflicts).toEqual([]);
  });

  it("takes the other tab's edit of a note this tab did not touch", () => {
    const tab = { notes: [note("noteaaaa", "A", "mine"), note("notebbbb", "B")], folders: [] };
    const device = { notes: [note("noteaaaa", "A"), note("notebbbb", "B", "theirs")], folders: [] };
    const out = mergeNotebooks({ ...base, folders: [] }, tab, device);
    expect(out.notes.find((n) => n.id === "noteaaaa")!.content).toBe("mine");
    expect(out.notes.find((n) => n.id === "notebbbb")!.content).toBe("theirs");
  });

  it("when both edited one note, the device copy stays and this tab's text is kept beside it", () => {
    const tab = { notes: [note("noteaaaa", "A", "text from this tab", { updated: 5 }), note("notebbbb", "B")], folders: [] };
    const device = { notes: [note("noteaaaa", "A", "text from the other tab", { updated: 9 }), note("notebbbb", "B")], folders: [] };
    const out = mergeNotebooks({ ...base, folders: [] }, tab, device);
    expect(out.notes.find((n) => n.id === "noteaaaa")!.content).toBe("text from the other tab");
    const copy = out.notes.find((n) => n.title === "A (conflict from another tab)");
    expect(copy?.content, "this tab's text is not lost").toBe("text from this tab");
    expect(out.conflicts).toEqual([{ kind: "both-edited", id: "noteaaaa", title: "A", copyId: copy!.id }]);
  });

  it("a retried save does not make a second conflict copy", () => {
    const tab = { notes: [note("noteaaaa", "A", "text from this tab", { updated: 5 })], folders: [] };
    const device = { notes: [note("noteaaaa", "A", "other", { updated: 9 })], folders: [] };
    const first = mergeNotebooks({ notes: [note("noteaaaa", "A")], folders: [] }, tab, device);
    const second = mergeNotebooks({ notes: [note("noteaaaa", "A")], folders: [] }, tab, { notes: first.notes, folders: [] });
    expect(second.notes.filter((n) => n.title.includes("conflict"))).toHaveLength(1);
  });

  it("a note this tab deleted, which nobody touched, is deleted", () => {
    const out = mergeNotebooks(base, { notes: [note("noteaaaa", "A")], folders: ["Work"] }, base);
    expect(titles(out.notes)).toEqual(["A"]);
    expect(out.conflicts).toEqual([]);
  });

  it("a note this tab deleted, which the other tab edited, stays and is reported", () => {
    const device = { notes: [note("noteaaaa", "A"), note("notebbbb", "B", "edited elsewhere")], folders: ["Work"] };
    const out = mergeNotebooks(base, { notes: [note("noteaaaa", "A")], folders: ["Work"] }, device);
    expect(out.notes.find((n) => n.id === "notebbbb")!.content).toBe("edited elsewhere");
    expect(out.conflicts).toEqual([{ kind: "deleted-here-edited-elsewhere", id: "notebbbb", title: "B" }]);
  });

  it("a note this tab edited, which the other tab deleted, is kept and reported", () => {
    const tab = { notes: [note("noteaaaa", "A", "kept text"), note("notebbbb", "B")], folders: ["Work"] };
    const out = mergeNotebooks(base, tab, { notes: [note("notebbbb", "B")], folders: ["Work"] });
    expect(out.notes.find((n) => n.id === "noteaaaa")!.content).toBe("kept text");
    expect(out.conflicts).toEqual([{ kind: "edited-here-deleted-elsewhere", id: "noteaaaa", title: "A" }]);
  });

  it("folders are a set: each tab's additions and removals both apply", () => {
    const out = mergeNotebooks(
      { notes: [], folders: ["Work", "Old"] },
      { notes: [], folders: ["Work", "Old", "Mine"] },
      { notes: [], folders: ["Work", "Theirs"] },
    );
    expect(out.folders.sort()).toEqual(["Mine", "Theirs", "Work", "Old"].filter((f) => f !== "Old").sort());
  });

  it("never drops text: every input text is in the output", () => {
    const tab = { notes: [note("noteaaaa", "A", "T-A"), note("notexxxx", "X", "T-X")], folders: [] };
    const device = { notes: [note("noteaaaa", "A", "D-A"), note("notebbbb", "B", "D-B"), note("noteyyyy", "Y", "D-Y")], folders: [] };
    const out = mergeNotebooks({ notes: [note("noteaaaa", "A"), note("notebbbb", "B")], folders: [] }, tab, device);
    const all = out.notes.map((n) => n.content).join("|");
    for (const text of ["T-A", "T-X", "D-A", "D-Y"]) expect(all).toContain(text);
  });

  it("a conflict copy carries no favourite star and no import fingerprint", () => {
    const copy = conflictCopy(note("noteaaaa", "A", "notexxxx", { favouritedAt: 5, importedHash: "h", importedFrom: "f", importedLength: 1 }));
    expect(copy.favouritedAt).toBeUndefined();
    expect(copy.importedHash).toBeUndefined();
  });

  it("sameNote ignores nothing that is data", () => {
    expect(sameNote(note("noteaaaa", "A"), note("noteaaaa", "A"))).toBe(true);
    expect(sameNote(note("noteaaaa", "A"), note("noteaaaa", "A", "# A\n", { favouritedAt: 1 }))).toBe(false);
  });
});

describe("what a tab keeps after a merge", () => {
  it("keeps what was typed while the write was in flight, and takes the other tab's note", () => {
    const sent = [note("noteaaaa", "A", "sent")];
    const merged = [note("noteaaaa", "A", "sent"), note("notecccc", "C", "from the other tab")];
    const current = [note("noteaaaa", "A", "typed after sending")];
    const out = reconcile(current, sent, merged);
    expect(out.find((n) => n.id === "noteaaaa")!.content).toBe("typed after sending");
    expect(titles(out)).toEqual(["A", "C"]);
  });

  it("a note the person deleted while the write was in flight stays deleted here", () => {
    const sent = [note("noteaaaa", "A"), note("notebbbb", "B")];
    const out = reconcile([note("noteaaaa", "A")], sent, sent);
    expect(titles(out)).toEqual(["A"]);
  });

  it("drops a note the other tab removed, when this tab had not touched it since", () => {
    const sent = [note("noteaaaa", "A"), note("notebbbb", "B")];
    expect(titles(reconcile(sent, sent, [note("noteaaaa", "A")]))).toEqual(["A"]);
  });
});

describe("two tabs, one device", () => {
  it("a stale tab saving does not erase the note another tab wrote (the tabs.spec defect)", async () => {
    const welcome = note("welcome1", "Welcome to MindCraft", "# Welcome\n");
    const { id, notes } = await openSpace([welcome]);
    // Another tab creates a note after this tab loaded.
    await otherTabWrites(id, (r) => ({ ...r, notes: [...r.notes, note("second01", "Two tab note", "written in the first tab")] }));
    // This tab, which never saw it, edits a different note and saves.
    const out = await saveSpaceNotes(id, { notes: [{ ...notes[0], content: "# Welcome\n- edited in the second tab\n" }], folders: [] });

    const device = await stored(id);
    expect(titles(device.notes).sort()).toEqual(["Two tab note", "Welcome to MindCraft"]);
    expect(device.notes.find((n) => n.id === "welcome1")!.content).toContain("edited in the second tab");
    expect(out.merged, "the tab is told the device held more than it sent").toBe(true);
    expect(titles(out.notes).sort()).toEqual(["Two tab note", "Welcome to MindCraft"]);
  });

  it("the other direction too: the tab that wrote first is not undone by the stale tab's later save", async () => {
    const { id, notes } = await openSpace([note("noteaaaa", "A", "one")]);
    await otherTabWrites(id, (r) => ({ ...r, notes: r.notes.map((n) => (n.id === "noteaaaa" ? { ...n, content: "one, edited in the other tab" } : n)) }));
    await saveSpaceNotes(id, { notes: [...notes, note("notennnn", "New here", "made in this tab")], folders: [] });
    const device = await stored(id);
    expect(device.notes.find((n) => n.id === "noteaaaa")!.content).toBe("one, edited in the other tab");
    expect(titles(device.notes)).toContain("New here");
  });

  it("two tabs editing the same note lose no text", async () => {
    const { id, notes } = await openSpace([note("noteaaaa", "A", "start")]);
    await otherTabWrites(id, (r) => ({ ...r, notes: [{ ...r.notes[0], content: "other tab text", updated: 9 }] }));
    const out = await saveSpaceNotes(id, { notes: [{ ...notes[0], content: "this tab text", updated: 7 }], folders: [] });
    const device = await stored(id);
    expect(device.notes.map((n) => n.content).sort()).toEqual(["other tab text", "this tab text"]);
    expect(out.conflicts[0]?.kind).toBe("both-edited");
    expect(titles(device.notes)).toContain("A (conflict from another tab)");
  });

  it("an ordinary single-tab save writes the tab's notebook as it is and reports no merge", async () => {
    const { id, notes } = await openSpace([note("noteaaaa", "A", "one")]);
    const first = await saveSpaceNotes(id, { notes: [{ ...notes[0], content: "two" }], folders: ["F"] });
    expect(first.merged).toBe(false);
    const second = await saveSpaceNotes(id, { notes: [{ ...notes[0], content: "three" }], folders: ["F"] });
    expect(second.merged).toBe(false);
    const device = await stored(id);
    expect(device.notes[0].content).toBe("three");
    expect(device.rev, "one revision per committed save").toBe(2);
  });

  it("a save after another tab's write is merged once, and the next save is a plain write again", async () => {
    const { id, notes } = await openSpace([note("noteaaaa", "A")]);
    await otherTabWrites(id, (r) => ({ ...r, notes: [...r.notes, note("notecccc", "C")] }));
    const first = await saveSpaceNotes(id, { notes, folders: [] });
    expect(first.merged).toBe(true);
    const second = await saveSpaceNotes(id, { notes: first.notes, folders: [] });
    expect(second.merged).toBe(false);
    expect(titles((await stored(id)).notes).sort()).toEqual(["A", "C"]);
  });

  it("the mirror an older build reads carries the merged notebook, not the stale one", async () => {
    const { id, notes } = await openSpace([note("noteaaaa", "A")]);
    await otherTabWrites(id, (r) => ({ ...r, notes: [...r.notes, note("notecccc", "C")] }));
    await saveSpaceNotes(id, { notes, folders: [] }, 60_000);
    await flushMirror();
    const mirror = await readDoc<MirrorRecord>(WORKSPACE_KEY);
    expect(mirror?.mirror).toBe(true);
    expect(titles(mirror!.notes).sort()).toEqual(["A", "C"]);
  });

  it("a space's record keeps its shape: notes and folders, with the revision as the only addition", async () => {
    const { id, notes } = await openSpace([note("noteaaaa", "A")], ["F"]);
    await saveSpaceNotes(id, { notes, folders: ["F"] });
    expect(Object.keys(await stored(id)).sort()).toEqual(["folders", "notes", "rev"]);
  });

  it("a revision on the record does not make a notebook differ from its copy", () => {
    expect(sameNotebook({ notes: [note("noteaaaa", "A")], folders: [] }, { notes: [note("noteaaaa", "A")], folders: [], rev: 4 } as never)).toBe(true);
  });

  it("a tab that never read the space writes its notebook, as every save did before", async () => {
    const id = newSpaceId();
    await writeSpaces({ spaces: [{ id, name: "Notes", created: 10 }], schemaVersion: SPACES_SCHEMA_VERSION });
    await saveSpaceNotes(id, { notes: [note("noteaaaa", "A")], folders: [] });
    expect(titles((await stored(id)).notes)).toEqual(["A"]);
  });

  it("a space that was never written is an empty notebook for the merge, not an error", async () => {
    const id = newSpaceId();
    await writeSpaces({ spaces: [{ id, name: "Notes", created: 10 }], schemaVersion: SPACES_SCHEMA_VERSION });
    const loaded = await loadSpace(id);
    expect(loaded.status).toBe("loaded");
    await otherTabWrites(id, () => ({ notes: [note("notecccc", "C")], folders: [] }));
    const out = await saveSpaceNotes(id, { notes: [note("noteaaaa", "A")], folders: [] });
    expect(titles(out.notes).sort()).toEqual(["A", "C"]);
  });

  it("space isolation holds: a merge in one space never touches another", async () => {
    const one = await openSpace([note("noteaaaa", "In one")]);
    const twoId = newSpaceId();
    await writeDoc(workspaceKey(twoId), { notes: [note("notezzzz", "In two")], folders: [] });
    await otherTabWrites(one.id, (r) => ({ ...r, notes: [...r.notes, note("notecccc", "Added elsewhere")] }));
    await saveSpaceNotes(one.id, { notes: one.notes, folders: [] });
    expect(titles((await stored(twoId)).notes)).toEqual(["In two"]);
    expect(titles((await stored(one.id)).notes).sort()).toEqual(["Added elsewhere", "In one"]);
  });
});

describe("a writer that replaces the record keeps the revision moving", () => {
  it("putRecords with bumpRev moves the stored revision on, and a record with none starts at 1", async () => {
    const id = newSpaceId();
    const first = await putRecords([{ store: DOCS, key: workspaceKey(id), value: { notes: [], folders: [] }, bumpRev: true }]);
    expect((await stored(id)).rev).toBe(1);
    // The revision is reported from inside the write, so a caller does not have to read it back.
    expect(first[workspaceKey(id)]).toBe(1);
    const second = await putRecords([{ store: DOCS, key: workspaceKey(id), value: { notes: [note("noteaaaa", "A")], folders: [] }, bumpRev: true }]);
    expect((await stored(id)).rev).toBe(2);
    expect(second[workspaceKey(id)]).toBe(2);
    expect(titles((await stored(id)).notes)).toEqual(["A"]);
  });

  it("a stale tab does not write over a record an import replaced: its save merges", async () => {
    const { id, notes } = await openSpace([note("noteaaaa", "A")]);
    await saveSpaceNotes(id, { notes, folders: [] }); // rev 1 on the device, this tab at 1
    // Another tab imports: the record is replaced and the revision moves on.
    await putRecords([{ store: DOCS, key: workspaceKey(id), value: { notes: [note("noteaaaa", "A"), note("noteimpo", "Imported")], folders: [] }, bumpRev: true }]);
    const res = await saveSpaceNotes(id, { notes: [note("noteaaaa", "A", "typed here")], folders: [] }, 5);
    expect(titles((await stored(id)).notes).sort()).toEqual(["A", "Imported"]);
    expect(res.merged).toBe(true);
  });

  it("an import takes the revision it committed, so a note another tab wrote in the window survives", async () => {
    const { id, notes } = await openSpace([note("noteaaaa", "A", "start")]);
    await saveSpaceNotes(id, { notes, folders: [] }, 5); // the record is at revision 1, this tab at 1
    const imported = { notes: [note("noteaaaa", "A", "imported")], folders: [] };
    const revs = await putRecords([{ store: DOCS, key: workspaceKey(id), value: imported, bumpRev: true }]);
    // Another tab writes in the window between the import and this tab's next save.
    await otherTabWrites(id, (r) => ({ ...r, notes: [...r.notes, note("notebetw", "Written between")] }));
    adoptCommitted(id, imported, revs[workspaceKey(id)]);
    const res = await saveSpaceNotes(id, { notes: [...imported.notes, note("noteedt1", "Typed here")], folders: [] }, 5);
    const after = titles((await stored(id)).notes);
    expect(after).toContain("Written between");
    expect(after).toContain("Typed here");
    expect(after).toContain("A");
    expect(res.merged).toBe(true);
  });

  it("a stale tab does not write over an edit another tab made through the edit path (revision moved)", async () => {
    const { id, notes } = await openSpace([note("noteaaaa", "A"), note("notebbbb", "B")]);
    await otherTabWrites(id, (r) => ({ ...r, notes: r.notes.map((n) => (n.id === "noteaaaa" ? { ...n, content: "AI text", updated: 99 } : n)) }));
    await saveSpaceNotes(id, { notes: [notes[0], { ...notes[1], content: "typed in B" }], folders: [] }, 5);
    const rec = await stored(id);
    expect(rec.notes.find((n) => n.id === "noteaaaa")!.content).toBe("AI text");
    expect(rec.notes.find((n) => n.id === "notebbbb")!.content).toBe("typed in B");
  });
});

describe("typing while a conflicting write is in flight", () => {
  it("keeps the committed text as its own note, so the next save cannot write over it", () => {
    const sent = [note("noteaaaa", "A", "tab text")];
    const device = note("noteaaaa", "A", "other tab text", { updated: 50 });
    const copy = conflictCopy(sent[0]);
    const merged = [device, copy];
    const current = [note("noteaaaa", "A", "tab text, and then more")];
    const out = reconcile(current, sent, merged);
    expect(out.find((n) => n.id === "noteaaaa")!.content).toBe("tab text, and then more");
    const all = out.map((n) => n.content);
    expect(all).toContain("other tab text");
    expect(all).toContain("tab text");
  });

  it("the whole sequence through storage loses no text from either tab", async () => {
    const { id, notes } = await openSpace([note("noteaaaa", "A", "start")]);
    await otherTabWrites(id, (r) => ({ ...r, notes: [note("noteaaaa", "A", "other tab text", { updated: 50 })] }));
    const sent = [{ ...notes[0], content: "tab text", updated: 40 }];
    const saved = await saveSpaceNotes(id, { notes: sent, folders: [] }, 5);
    const current = [{ ...sent[0], content: "tab text and more", updated: 60 }];
    const onScreen = reconcile(current, sent, saved.notes);
    await saveSpaceNotes(id, { notes: onScreen, folders: [] }, 5);
    const texts = (await stored(id)).notes.map((n) => n.content);
    expect(texts).toContain("other tab text");
    expect(texts).toContain("tab text and more");
    expect(texts).toContain("tab text");
  });
});
