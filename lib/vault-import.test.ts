import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Note } from "./notes";
import { cleanVaultFolder, foldersOf, importVault, mimeFor, planVault, rewriteNote, folderReader, type VaultReader } from "./vault-import";
import { clearStagedVaults, peekVault, stageVault } from "./vault-stage";
import { createRegistry, undoLast } from "./commands/registry";
import { createHistory, record } from "./commands/history";
import { noteCommands } from "./commands/note-commands";
import type { NotesState } from "./commands/types";

const mk = (over: Partial<Note> = {}): Note => ({ id: "a1", title: "Alpha", folder: "", content: "# Alpha\n", created: 1, updated: 1, ...over });

describe("a vault becomes a plan", () => {
  it("sorts notes, files and canvas apart, and keeps the folders", () => {
    const plan = planVault([
      { path: "Notes/Ideas/Big idea.md", size: 10 },
      { path: "Notes/photo.jpg", size: 20 },
      { path: "Boards/Map.canvas", size: 30 },
      { path: "Notes/readme.txt", size: 5 },
    ]);
    expect(plan.notes).toEqual([{ path: "Notes/Ideas/Big idea.md", title: "Big idea", folder: "Notes/Ideas", mtime: undefined, size: 10 }]);
    expect(plan.files.map((f) => f.path)).toEqual(["Notes/photo.jpg", "Notes/readme.txt"]);
    expect(plan.canvas).toBe(1);
  });

  it("leaves the plugin and trash folders behind, counted", () => {
    const plan = planVault([
      { path: ".obsidian/app.json", size: 1 },
      { path: ".trash/Old note.md", size: 1 },
      { path: "__MACOSX/._x.md", size: 1 },
      { path: "Keep.md", size: 1 },
    ]);
    expect(plan.hidden).toBe(3);
    expect(plan.notes.map((n) => n.title)).toEqual(["Keep"]);
  });

  it("keeps an Arabic folder and file name as written", () => {
    const plan = planVault([{ path: "ملاحظات/يوميات/الاثنين.md", size: 1 }]);
    expect(plan.notes[0]).toMatchObject({ title: "الاثنين", folder: "ملاحظات/يوميات" });
  });

  it("refuses a path that would climb out of the folder", () => {
    const plan = planVault([{ path: "../escape.md", size: 1 }]);
    expect(plan.notes).toHaveLength(0);
    expect(plan.skipped[0].reason).toBe("unusable path");
  });

  it("lists every parent folder of a nested note", () => {
    expect(foldersOf([{ folder: "A/B/C" }, { folder: "A" }])).toEqual(["A", "A/B", "A/B/C"]);
  });

  it("cleans a folder path without touching its letters", () => {
    expect(cleanVaultFolder("/ملاحظات // أفكار/")).toBe("ملاحظات/أفكار");
  });

  it("names the type of a stored file from its extension", () => {
    expect(mimeFor("a.JPG")).toBe("image/jpeg");
    expect(mimeFor("b.pdf")).toBe("application/pdf");
    expect(mimeFor("c.unknown")).toBe("application/octet-stream");
  });
});

describe("a note's references are pointed at the stored files", () => {
  const files = new Map([["photo.jpg", "f1"], ["notes/doc.pdf", "f2"]]);
  const titles = new Set(["alpha"]);

  it("turns an embedded picture into a picture", () => {
    const out = rewriteNote("Look: ![[photo.jpg]]", files, titles);
    expect(out.content).toBe("Look: ![photo.jpg](attach:f1)");
    expect(out.attached).toBe(1);
  });

  it("keeps an alias as the label", () => {
    expect(rewriteNote("[[notes/doc.pdf|the brief]]", files, titles).content).toBe("[the brief](attach:f2)");
  });

  it("leaves a note embed alone, because it points at a note", () => {
    const out = rewriteNote("![[Alpha]]", files, titles);
    expect(out.content).toBe("![[Alpha]]");
    expect(out.unresolved).toEqual([]);
  });

  it("rewrites a markdown picture and keeps its alt text", () => {
    expect(rewriteNote("![](images/photo.jpg)", files, titles).content).toBe("![](attach:f1)");
  });

  it("leaves a web address alone", () => {
    const out = rewriteNote("![](https://example.com/a.png)", files, titles);
    expect(out.content).toBe("![](https://example.com/a.png)");
    expect(out.missing).toEqual([]);
  });

  it("counts a link to a note that is not in the notebook", () => {
    expect(rewriteNote("[[Missing note]] and [[Alpha]]", files, titles).unresolved).toEqual(["Missing note"]);
  });

  it("counts a picture the vault did not bring", () => {
    expect(rewriteNote("![[gone.png]]", files, titles).missing).toEqual(["gone.png"]);
  });

  it("does not touch what is inside a code span", () => {
    const out = rewriteNote("`![[photo.jpg]]`", files, titles);
    expect(out.content).toBe("`![[photo.jpg]]`");
    expect(out.attached).toBe(0);
  });

  it("rewrites several references in one pass without shifting the others", () => {
    const out = rewriteNote("![[photo.jpg]] then [[notes/doc.pdf]]", files, titles);
    expect(out.content).toBe("![photo.jpg](attach:f1) then [doc.pdf](attach:f2)");
  });
});

describe("importing a vault", () => {
  const reader: VaultReader = {
    entries: [
      { path: "Notes/One.md", size: 20 },
      { path: "Notes/Two.md", size: 20 },
      { path: "Notes/pic.png", size: 4 },
      { path: "Notes/Board.canvas", size: 4 },
      { path: "Other/One.md", size: 10 },
    ],
    read: async (path: string) => {
      const bodies: Record<string, string> = {
        "Notes/One.md": "# One\n\n![[pic.png]] and [[Two]] and [[Nowhere]]",
        "Notes/Two.md": "# Two\n\nhello",
        "Other/One.md": "# One\n\nsecond note with the same name",
        "Notes/pic.png": "png!",
      };
      return new Blob([bodies[path] ?? ""]);
    },
  };

  it("stores files, rewrites references and commits once", async () => {
    const commit = vi.fn(() => true);
    const result = await importVault(reader, [], { storeFile: async () => ({ id: "f1" }), commit, now: () => 1000 });
    expect(result.files).toBe(1);
    expect(result.notes).toBe(3);
    expect(result.canvas).toBe(1);
    expect(commit).toHaveBeenCalledTimes(1);
    const [notes, folders] = commit.mock.calls[0] as unknown as [Note[], string[]];
    expect(folders).toEqual(["Notes", "Other"]);
    expect(notes[0].content).toContain("![pic.png](attach:f1)");
    expect(notes[0].content).toContain("[[Two]]");
    expect(result.attachedRefs).toBe(1);
    expect(result.unresolved).toEqual(["Nowhere"]);
  });

  it("suffixes a clashing name and counts it instead of overwriting", async () => {
    const commit = vi.fn(() => true);
    const existing = [mk({ id: "x1", title: "One" })];
    const result = await importVault(reader, existing, { storeFile: async () => ({ id: "f1" }), commit, now: () => 1000 });
    const [notes] = commit.mock.calls[0] as unknown as [Note[]];
    expect(notes.map((n) => n.title)).toEqual(["One 2", "Two", "One 3"]);
    expect(result.renamed).toEqual([{ from: "One", to: "One 2" }, { from: "One", to: "One 3" }]);
    // the note that was already there is untouched
    expect(existing[0].title).toBe("One");
  });

  it("names a file too large to store instead of filling the device", async () => {
    const big: VaultReader = { entries: [{ path: "video.mp4", size: 40 * 1024 * 1024 }], read: async () => new Blob(["x"]) };
    const storeFile = vi.fn(async () => ({ id: "f1" }));
    const result = await importVault(big, [], { storeFile, commit: () => true });
    expect(storeFile).not.toHaveBeenCalled();
    expect(result.skippedFiles[0].reason).toContain("10 MB");
  });

  it("reports a file that could not be read and still brings the notes in", async () => {
    const broken: VaultReader = {
      entries: [{ path: "a.md", size: 4 }, { path: "b.png", size: 4 }],
      read: async (p: string) => {
        if (p.endsWith(".png")) throw new Error("corrupt");
        return new Blob(["# A\n"]);
      },
    };
    const result = await importVault(broken, [], { storeFile: async () => ({ id: "f1" }), commit: () => true });
    expect(result.skippedFiles).toEqual([{ path: "b.png", reason: "corrupt" }]);
    expect(result.notes).toBe(1);
  });

  it("stops when the person stops it, and commits nothing", async () => {
    const ctl = new AbortController();
    ctl.abort();
    const commit = vi.fn(() => true);
    const result = await importVault(reader, [], { storeFile: async () => ({ id: "f1" }), commit, signal: ctl.signal });
    expect(result.cancelled).toBe(true);
    expect(commit).not.toHaveBeenCalled();
  });

  it("reads a picked folder the same way", async () => {
    const files = [{ path: "Vault/A.md", file: new File(["# A\n"], "A.md") }];
    const r = folderReader(files);
    expect(r.entries).toMatchObject([{ path: "Vault/A.md", size: 4 }]);
    expect(await (await r.read("Vault/A.md")).text()).toBe("# A\n");
  });
});

describe("the whole import is one undo step", () => {
  beforeEach(() => clearStagedVaults());

  it("adds every note and folder in one command, and takes them back together", () => {
    const registry = createRegistry<NotesState>(noteCommands<NotesState>({ renameLinks: (c) => c }));
    const staged = stageVault([mk({ id: "n1", title: "One", folder: "A" }), mk({ id: "n2", title: "Two", folder: "A/B" })], ["A", "A/B"]);
    expect(peekVault(staged)?.notes).toHaveLength(2);
    const before: NotesState = { notes: [mk({ id: "keep", title: "Keep" })], folders: [] };
    const out = registry.dispatch(before, { id: "vault.import", args: { token: staged, at: 5 } });
    expect(out.ok).toBe(true);
    if (!out.ok) return;
    expect(out.state.notes.map((n) => n.title)).toEqual(["One", "Two", "Keep"]);
    expect(out.state.folders).toEqual(["A", "A/B"]);
    const undone = undoLast(registry, record(createHistory(), out.entry), out.state);
    expect(undone.ok).toBe(true);
    if (!undone.ok) return;
    expect(undone.state.notes.map((n) => n.id)).toEqual(["keep"]);
    expect(undone.state.folders).toEqual([]);
  });

  it("refuses a token that is no longer in memory instead of importing nothing quietly", () => {
    const registry = createRegistry<NotesState>(noteCommands<NotesState>({ renameLinks: (c) => c }));
    const out = registry.dispatch({ notes: [], folders: [] }, { id: "vault.import", args: { token: "gone", at: 5 } });
    expect(out.ok).toBe(false);
  });
});
