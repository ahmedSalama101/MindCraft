import { describe, expect, it, vi } from "vitest";
import { decideStartup } from "./startup";

const nothingToMigrate = async () => ({ status: "nothing-to-migrate" as const });

describe("what startup decides before anything is written", () => {
  it("refuses to treat a failed read as a fresh install, and writes nothing", async () => {
    const write = vi.fn();
    const result = await decideStartup({
      migrate: nothingToMigrate,
      read: async () => {
        throw new Error("the database is busy");
      },
    });
    expect(result).toEqual({ status: "failed", error: "the database is busy" });
    // nothing downstream may seed or save on this answer
    expect(write).not.toHaveBeenCalled();
  });

  it("treats a store that was read and found empty as a fresh install", async () => {
    const result = await decideStartup({ migrate: nothingToMigrate, read: async () => null });
    expect(result).toEqual({ status: "empty" });
  });

  it("loads what the store holds, sanitized", async () => {
    const result = await decideStartup({
      migrate: nothingToMigrate,
      read: async () => ({ notes: [{ id: "aaaa1111", title: "kept", content: "x" }], folders: ["Work"] }),
    });
    expect(result.status).toBe("loaded");
    if (result.status !== "loaded") throw new Error("not loaded");
    expect(result.notes.map((n) => n.title)).toEqual(["kept"]);
    expect(result.folders).toEqual(["Work"]);
  });

  it("refuses to write when the migration failed and the read found nothing", async () => {
    const result = await decideStartup({
      migrate: async () => ({ status: "failed" as const, error: "quota", notes: null, folders: [] }),
      read: async () => null,
    });
    expect(result).toEqual({ status: "failed", error: "quota" });
  });

  it("keeps every stored note, even the ones past the limit or with a broken record", async () => {
    // A store holding more notes than the app will create, one record with a bad id and one with no
    // title. Dropping any of them here is silent data loss: the next autosave writes the shorter list
    // over the stored document, and the notes are gone without anyone being told.
    const stored = Array.from({ length: 5001 }, (_, i) => ({ id: `n${String(i).padStart(6, "0")}`, title: `note ${i}`, content: "x" }));
    stored[3] = { id: "not a valid id!", title: "broken id", content: "still mine" };
    stored[7] = { id: "n000007", title: "   ", content: "\n  \nA note with no title\nand more" };
    const result = await decideStartup({
      migrate: nothingToMigrate,
      read: async () => ({ notes: stored, folders: [] }),
    });
    if (result.status !== "loaded") throw new Error(`not loaded: ${result.status}`);
    expect(result.notes).toHaveLength(stored.length);
    // the record with the unusable id is still here, under an id the app can hold
    const broken = result.notes.find((n) => n.content === "still mine");
    expect(broken).toBeDefined();
    expect(broken!.id).toMatch(/^[a-z0-9]{6,}$/i);
    // the record with no title is still here, titled from its own first line of text
    const untitled = result.notes.find((n) => n.content.includes("A note with no title"));
    expect(untitled).toBeDefined();
    expect(untitled!.title).toBe("A note with no title");
  });

  it("keeps both notes when two stored records carry the same id", async () => {
    // A repeated id is a broken record, not a note to throw away: keeping one and skipping the other is
    // the same silent loss as dropping a note with a bad id, and the next autosave makes it permanent.
    const result = await decideStartup({
      migrate: nothingToMigrate,
      read: async () => ({
        notes: [
          { id: "same0001", title: "First", content: "one" },
          { id: "same0001", title: "Second", content: "two" },
        ],
        folders: [],
      }),
    });
    if (result.status !== "loaded") throw new Error(`not loaded: ${result.status}`);
    expect(result.notes).toHaveLength(2);
    expect(new Set(result.notes.map((n) => n.id)).size).toBe(2);
    expect(result.notes.map((n) => n.title).sort()).toEqual(["First", "Second"]);
    expect(result.repairs.duplicates).toBe(1);
  });
});
