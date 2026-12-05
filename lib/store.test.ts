import { beforeEach, describe, expect, it } from "vitest";
import { AI_KEY, StoreNotReadable, StorePurging, WORKSPACE_KEY, clearDocs, deleteDoc, describeStorageError, docKeys, readDoc, setPurgeInProgress, setStoreUnreadable, updateDoc, updateRecord, writeDoc } from "./store";
import type { Workspace } from "./store";

const workspace = (title: string): Workspace => ({
  notes: [{ id: "abc12345", title, folder: "", content: "# " + title, created: 1, updated: 2 }],
  folders: ["Projects"],
});

beforeEach(async () => {
  setStoreUnreadable(false);
  setPurgeInProgress(false);
  await clearDocs();
});

describe("the document store", () => {
  it("reads back exactly what it wrote", async () => {
    await writeDoc(WORKSPACE_KEY, workspace("First"));
    const back = await readDoc<Workspace>(WORKSPACE_KEY);
    expect(back).toEqual(workspace("First"));
  });

  it("replaces a document instead of duplicating it", async () => {
    await writeDoc(WORKSPACE_KEY, workspace("First"));
    await writeDoc(WORKSPACE_KEY, workspace("Second"));
    expect((await readDoc<Workspace>(WORKSPACE_KEY))?.notes[0].title).toBe("Second");
    expect(await docKeys()).toEqual([WORKSPACE_KEY]);
  });

  it("returns null for a document that was never written", async () => {
    expect(await readDoc("missing")).toBeNull();
  });

  it("deletes one document and leaves the others", async () => {
    await writeDoc(WORKSPACE_KEY, workspace("Keep"));
    await writeDoc(AI_KEY, { provider: "gemini", apiKey: "k" });
    await deleteDoc(AI_KEY);
    expect(await readDoc(AI_KEY)).toBeNull();
    expect(await readDoc<Workspace>(WORKSPACE_KEY)).not.toBeNull();
  });

  it("rejects when the device refuses the write, instead of pretending it saved", async () => {
    const original = IDBObjectStore.prototype.put;
    IDBObjectStore.prototype.put = function failingPut() {
      throw new DOMException("The quota has been exceeded.", "QuotaExceededError");
    } as typeof original;
    try {
      await expect(writeDoc(WORKSPACE_KEY, workspace("Never lands"))).rejects.toThrow();
      expect(await readDoc(WORKSPACE_KEY)).toBeNull();
    } finally {
      IDBObjectStore.prototype.put = original;
    }
  });
});

describe("error messages", () => {
  it("explains a full device", () => {
    expect(describeStorageError(new DOMException("full", "QuotaExceededError"))).toContain("out of space");
  });

  it("explains a browser that blocks storage", () => {
    expect(describeStorageError(new DOMException("blocked", "SecurityError"))).toContain("blocking storage");
  });

  it("falls back to the message it was given", () => {
    expect(describeStorageError(new Error("Something specific"))).toBe("Something specific");
    expect(describeStorageError(null)).toBe("The device refused to store the change.");
  });
});

describe("changing a document in place", () => {
  it("does not lose a change when two updates overlap", async () => {
    await writeDoc<{ n: number }>("counter", { n: 0 });
    await Promise.all([
      updateDoc<{ n: number }>("counter", (cur) => ({ n: (cur?.n ?? 0) + 1 })),
      updateDoc<{ n: number }>("counter", (cur) => ({ n: (cur?.n ?? 0) + 1 })),
    ]);
    expect((await readDoc<{ n: number }>("counter"))?.n).toBe(2);
  });

  it("keeps the old value when the change throws", async () => {
    await writeDoc<{ n: number }>("counter", { n: 7 });
    await expect(updateDoc<{ n: number }>("counter", () => { throw new Error("bad"); })).rejects.toThrow("bad");
    expect((await readDoc<{ n: number }>("counter"))?.n).toBe(7);
  });

  it("starts from nothing when the document does not exist yet", async () => {
    const made = await updateDoc<{ n: number }>("fresh", (cur) => ({ n: (cur?.n ?? 0) + 5 }));
    expect(made.n).toBe(5);
  });
});

describe("a store that could not be read", () => {
  /** A start whose first read failed leaves the notebook in memory empty, and every writer in the app
   *  is holding that empty notebook. Writing it is how a storage hiccup becomes "his notes are gone",
   *  so the writers refuse here, at the only place every one of them passes through. */
  it("refuses every write and leaves what is stored exactly as it was", async () => {
    const stored = workspace("Stored before the failed start");
    await writeDoc(WORKSPACE_KEY, stored);
    setStoreUnreadable(true);
    try {
      await expect(writeDoc(WORKSPACE_KEY, workspace("Written by a failed start"))).rejects.toBeInstanceOf(StoreNotReadable);
      await expect(
        updateDoc<Workspace>(WORKSPACE_KEY, () => workspace("Written by a failed start")),
      ).rejects.toBeInstanceOf(StoreNotReadable);
    } finally {
      setStoreUnreadable(false);
    }
    expect(await readDoc<Workspace>(WORKSPACE_KEY), "the stored notebook must be untouched").toEqual(stored);
  });

  it("still allows the device to be erased, which does not depend on reading it", async () => {
    await writeDoc(WORKSPACE_KEY, workspace("About to be erased"));
    setStoreUnreadable(true);
    try {
      await clearDocs();
    } finally {
      setStoreUnreadable(false);
    }
    expect(await docKeys()).toEqual([]);
  });

  it("says what happened in words a person can act on", () => {
    const message = describeStorageError(new StoreNotReadable());
    expect(message).toContain("could not read your notes when it started");
    expect(message).toContain("Reload");
  });
});

describe("updateRecord when the write itself cannot start", () => {
  it("rejects with the storage error instead of letting it escape as an uncaught exception", async () => {
    // store.put throws synchronously when the quota is gone or the store has disappeared. That throw used
    // to leave the request callback and become an "Uncaught exception in event handler": the caller's own
    // failure message never ran, so a settings write failed with nothing said.
    const original = IDBObjectStore.prototype.put;
    IDBObjectStore.prototype.put = function (this: IDBObjectStore) {
      throw new DOMException("The quota has been exceeded.", "QuotaExceededError");
    } as typeof IDBObjectStore.prototype.put;
    try {
      await expect(updateRecord<{ size: number }>("settings", "prefs", () => ({ size: 15 }))).rejects.toThrow(/quota/i);
    } finally {
      IDBObjectStore.prototype.put = original;
    }
  });
});

describe("a purge in progress", () => {
  /** The purge's own barrier is a write, so it has to be allowed through; every other write that lands
   *  while the purge is running would put back the notes it removed. */
  it("refuses every write, and leaves what is stored alone", async () => {
    const stored = workspace("Written before the purge");
    await writeDoc(WORKSPACE_KEY, stored);
    setPurgeInProgress(true);
    try {
      await expect(writeDoc(WORKSPACE_KEY, workspace("Written during the purge"))).rejects.toBeInstanceOf(StorePurging);
      await expect(
        updateDoc<Workspace>(WORKSPACE_KEY, () => workspace("Written during the purge")),
      ).rejects.toBeInstanceOf(StorePurging);
    } finally {
      setPurgeInProgress(false);
    }
    expect(await readDoc<Workspace>(WORKSPACE_KEY)).toEqual(stored);
  });

  it("lets writes through again once the flag is cleared, which is what a failed purge must do", async () => {
    setPurgeInProgress(true);
    setPurgeInProgress(false);
    await writeDoc(WORKSPACE_KEY, workspace("Written after the purge failed"));
    expect((await readDoc<Workspace>(WORKSPACE_KEY))?.notes[0].title).toBe("Written after the purge failed");
  });

  it("says what happened in words a person can act on", () => {
    expect(describeStorageError(new StorePurging())).toContain("erasing this device");
  });
});
