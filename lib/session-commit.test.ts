import { describe, expect, it, vi } from "vitest";
import type { Note } from "./notes";
import { coalesce, mergeKey, runCommand, type CommitPorts } from "./session-commit";
import { WriteConflict } from "./store";

const mk = (id: string, content = "text"): Note => ({ id, title: id, folder: "", content, created: 1, updated: 1 });

describe("commands coalesce on their merge key", () => {
  it("folds two edits of the same note into the later one, so typing is one write per window", () => {
    const first = { kind: "note.set" as const, id: "a", next: mk("a", "a") };
    const second = { kind: "note.set" as const, id: "a", next: mk("a", "ab") };
    const pending = coalesce([first], second);
    expect(pending).toHaveLength(1);
    expect(pending[0]).toBe(second);
  });

  it("keeps commands for different notes apart", () => {
    const pending = coalesce([{ kind: "note.set", id: "a", next: mk("a") }], { kind: "note.set", id: "b", next: mk("b") });
    expect(pending.map(mergeKey)).toEqual(["a", "b"]);
  });

  it("does not fold a removal into a set, because that would change what the person did", () => {
    const pending = coalesce([{ kind: "note.set", id: "a", next: mk("a") }], { kind: "note.remove", id: "a" });
    expect(pending).toHaveLength(2);
  });
});

describe("a command is written through one function, with the revision this tab last committed", () => {
  const ports = (over: Partial<CommitPorts> = {}): CommitPorts => ({
    saveNote: vi.fn(async () => 2),
    removeNoteRow: vi.fn(async () => undefined),
    saveFolders: vi.fn(async () => 1),
    ...over,
  });

  it("passes the revision of the last commit, not the one at the time of the edit", async () => {
    const p = ports();
    const result = await runCommand({ kind: "note.set", id: "a", next: mk("a") }, { a: 7 }, p);
    expect(result).toEqual({ ok: true, rev: 2 });
    expect(p.saveNote).toHaveBeenCalledWith(expect.objectContaining({ id: "a" }), 7);
  });

  it("drops a refused command instead of retrying it", async () => {
    const saveNote = vi.fn(async () => { throw new WriteConflict("This note changed in another tab, so nothing was written over it."); });
    const result = await runCommand({ kind: "note.set", id: "a", next: mk("a") }, { a: 1 }, ports({ saveNote }));
    expect(result).toEqual({ ok: false, reason: "conflict", message: expect.stringContaining("another tab") });
    expect(saveNote).toHaveBeenCalledTimes(1);
  });

  it("reports a note that is already gone as gone, so the tab re-reads rather than rewrites it", async () => {
    const saveNote = vi.fn(async () => { throw new WriteConflict("This note is no longer on the device, so nothing was written."); });
    const result = await runCommand({ kind: "note.set", id: "a", next: mk("a") }, { a: 1 }, ports({ saveNote }));
    expect(result.ok).toBe(false);
    expect(!result.ok && result.reason).toBe("gone");
  });

  it("keeps a storage failure separate from a conflict", async () => {
    const saveNote = vi.fn(async () => { throw new Error("QuotaExceededError"); });
    const result = await runCommand({ kind: "note.set", id: "a", next: mk("a") }, { a: 1 }, ports({ saveNote }));
    expect(!result.ok && result.reason).toBe("storage");
  });
});
