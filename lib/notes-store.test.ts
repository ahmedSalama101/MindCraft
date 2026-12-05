import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Note } from "./notes";
import { loadWorkspace, migrateSnapshotToRows, noteKey, readNoteRow, removeNoteRow, saveNote, watchChanges } from "./notes-store";
import { WriteConflict, clearDocs, readDoc, readRevisioned, writeDoc } from "./store";

const mk = (id: string, title: string, over: Partial<Note> = {}): Note => ({
  id, title, folder: "", content: `# ${title}\n`, created: 1, updated: 1, ...over,
});

beforeEach(async () => {
  await clearDocs();
});

describe("notes are stored one row each, not as one workspace snapshot", () => {
  it("keeps a note another tab created, instead of erasing it on the next save", async () => {
    await saveNote(mk("a", "Mine"), null);
    const tabA = await loadWorkspace();
    expect(tabA.notes.map((n) => n.id)).toEqual(["a"]);

    await saveNote(mk("b", "Written in the other tab"), null);

    // tab A saves its own note again. Before per-note rows this wrote A's whole copy of the notebook and
    // the other tab's note was gone.
    await saveNote({ ...tabA.notes[0], content: "# Mine\n\nedited" }, tabA.revs.a);
    const after = await loadWorkspace();
    expect(after.notes.map((n) => n.id).sort()).toEqual(["a", "b"]);
    expect(after.notes.find((n) => n.id === "a")?.content).toBe("# Mine\n\nedited");
  });

  it("refuses a write from a tab whose copy of that note is stale", async () => {
    await saveNote(mk("a", "Mine"), null);
    const tabA = await loadWorkspace();
    const tabB = await loadWorkspace();

    await saveNote({ ...tabB.notes[0], content: "tab B text" }, tabB.revs.a);
    await expect(saveNote({ ...tabA.notes[0], content: "tab A text" }, tabA.revs.a)).rejects.toBeInstanceOf(WriteConflict);

    const stored = await readNoteRow("a");
    expect(stored?.value.content).toBe("tab B text");
  });

  it("refuses to create a note over one that already exists", async () => {
    await saveNote(mk("a", "Mine"), null);
    await expect(saveNote(mk("a", "A second note with the same id"), null)).rejects.toBeInstanceOf(WriteConflict);
  });

  it("removes a row only at the revision the caller saw", async () => {
    await saveNote(mk("a", "Mine"), null);
    const tabA = await loadWorkspace();
    await saveNote({ ...tabA.notes[0], content: "changed in another tab" }, tabA.revs.a);
    await expect(removeNoteRow("a", tabA.revs.a)).rejects.toBeInstanceOf(WriteConflict);
    expect(await readNoteRow("a")).not.toBeNull();
    const now = await readNoteRow("a");
    await removeNoteRow("a", now!.rev);
    expect(await readNoteRow("a")).toBeNull();
  });
});

describe("the old whole-workspace document is split into rows once", () => {
  it("turns the snapshot into one row per note and keeps the snapshot as a fallback", async () => {
    await writeDoc("workspace", { notes: [mk("a", "One"), mk("b", "Two")], folders: ["Work"] });
    await migrateSnapshotToRows();
    // kept, so an old cached shell still opens the notebook instead of seeing it empty
    expect(await readDoc("workspace")).not.toBeNull();
    const loaded = await loadWorkspace();
    expect(loaded.notes.map((n) => n.title)).toEqual(["One", "Two"]);
    expect(loaded.folders).toEqual(["Work"]);
  });

  it("does not import a note back after it was deleted, because the split happens once", async () => {
    await writeDoc("workspace", { notes: [mk("a", "One"), mk("b", "Two")], folders: [] });
    await migrateSnapshotToRows();
    const loaded = await loadWorkspace();
    await removeNoteRow("b", loaded.revs.b);
    const after = await loadWorkspace();
    expect(after.notes.map((n) => n.id)).toEqual(["a"]);
  });

  it("survives a crash mid-split: no marker, the snapshot intact, and the next load has every note", async () => {
    await writeDoc("workspace", { notes: [mk("a", "One"), mk("b", "Two"), mk("c", "Three")], folders: [] });
    const store = await import("./store");
    const real = store.writeRevisioned;
    let calls = 0;
    const spy = vi.spyOn(store, "writeRevisioned").mockImplementation((async (key: string, value: unknown, rev: number | null) => {
      calls++;
      if (calls === 2) throw new Error("the tab died here");
      return real(key as never, value as never, rev as never);
    }) as never);
    await expect(migrateSnapshotToRows()).rejects.toThrow();
    spy.mockRestore();
    expect(await readDoc("workspace")).not.toBeNull();
    const loaded = await loadWorkspace();
    expect(loaded.notes.map((n) => n.title).sort()).toEqual(["One", "Three", "Two"]);
  });

  it("does not overwrite a note the device already has, and can run twice", async () => {
    await saveNote(mk("a", "On the device"), null);
    await writeDoc("workspace", { notes: [mk("a", "From the snapshot"), mk("b", "Only in the snapshot")], folders: [] });
    await migrateSnapshotToRows();
    await migrateSnapshotToRows();
    const loaded = await loadWorkspace();
    expect(loaded.notes.find((n) => n.id === "a")?.title).toBe("On the device");
    expect(loaded.notes.find((n) => n.id === "b")?.title).toBe("Only in the snapshot");
  });
});

type Msg = { data: unknown };
type Ch = { onmessage: ((e: Msg) => void) | null; postMessage: (v: unknown) => void; close: () => void };

/** A BroadcastChannel that delivers to the other channels on the same name, like the real one. */
function fakeChannel(): new (name: string) => Ch {
  const rooms = new Map<string, Set<Ch & { deliver: (m: Msg) => void }>>();
  class Fake {
    onmessage: ((e: Msg) => void) | null = null;
    private self = this as unknown as Ch & { deliver: (m: Msg) => void };
    private room: Set<Ch & { deliver: (m: Msg) => void }>;
    constructor(name: string) {
      if (!rooms.has(name)) rooms.set(name, new Set());
      this.room = rooms.get(name)!;
      this.self.deliver = (m: Msg) => this.onmessage?.(m);
      this.room.add(this.self);
    }
    postMessage(data: unknown) { for (const other of this.room) if (other !== this.self) other.deliver({ data }); }
    close() { this.room.delete(this.self); }
  }
  return Fake as unknown as new (name: string) => Ch;
}

describe("a change reaches the other tabs", () => {
  const withChannel = async (value: unknown, run: () => Promise<void>) => {
    const real = (globalThis as { BroadcastChannel?: unknown }).BroadcastChannel;
    (globalThis as { BroadcastChannel?: unknown }).BroadcastChannel = value;
    try { await run(); } finally { (globalThis as { BroadcastChannel?: unknown }).BroadcastChannel = real; }
  };

  it("tells another tab which note changed, and the tab reads the row from the device", async () => {
    await withChannel(fakeChannel(), async () => {
      const heard: string[] = [];
      const stop = watchChanges((c) => heard.push(c.type === "note" ? `note:${c.id}:${c.rev}` : c.type));
      await saveNote(mk("a", "Mine"), null);
      stop();
      expect(heard).toEqual(["note:a:1"]);
      const row = await readRevisioned<Note>(noteKey("a"));
      expect(row?.value.title).toBe("Mine");
    });
  });

  it("falls back to a storage ping where BroadcastChannel is missing", async () => {
    await withChannel(undefined, async () => {
      const heard: string[] = [];
      const stop = watchChanges((c) => heard.push(c.type));
      window.dispatchEvent(new StorageEvent("storage", { key: "mindcraft:workspace-change", newValue: JSON.stringify({ type: "removed", id: "a", at: 1 }) }));
      stop();
      expect(heard).toEqual(["removed"]);
    });
  });
});
