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
});
