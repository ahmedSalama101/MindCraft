import { describe, expect, it } from "vitest";
import type { Note } from "./notes";
import { exportFiles, exportPath, exportZip } from "./vault-export";
import { importVault } from "./vault-import";
import { readZipDirectory, readZipText, writeZip } from "./zip";

/**
 * The export is the inverse of the vault importer, so the test is a round trip: build a notebook, write it out
 * as the archive a person would download, and read it back through the importer that already exists. Anything
 * the export drops - a folder, a title, a note, a character of a body - comes back as a missing note.
 */
const note = (over: Partial<Note> & { id: string; title: string }): Note => ({
  folder: "", content: "", created: 1, updated: 1, ...over,
});

const notebook: Note[] = [
  note({ id: "1", title: "Welcome", content: "# Welcome\n\nfirst note\n" }),
  note({ id: "2", title: "Launch", folder: "Projects", content: "# Launch\n\nship it\n" }),
  note({ id: "3", title: "Plan", folder: "Projects/2026", content: "# Plan\n\n- one\n- two\n" }),
  note({ id: "4", title: "ملاحظات", folder: "عربي", content: "# ملاحظات\n\nسطر\n" }),
  note({ id: "5", title: "Gone", content: "# Gone\n\ntrashed\n", deletedAt: 2 }),
];

describe("the files an export writes", () => {
  it("keeps every live note, in its folder, and leaves the trash out", () => {
    const files = exportFiles(notebook);
    expect(files.map((f) => f.path).sort()).toEqual([
      "Projects/2026/Plan.md",
      "Projects/Launch.md",
      "Welcome.md",
      "عربي/ملاحظات.md",
    ]);
  });

  it("makes a title that is not a filename safe, without losing the note", () => {
    expect(exportPath({ title: "Q3: plan/budget?", folder: "" })).toBe("Q3_ plan_budget_.md");
  });

  it("numbers a collision instead of overwriting a file", () => {
    const taken = new Set<string>();
    const first = exportPath({ title: "Notes", folder: "Inbox" }, taken);
    const second = exportPath({ title: "Notes", folder: "Inbox" }, taken);
    const third = exportPath({ title: "Notes", folder: "Inbox" }, taken);
    expect([first, second, third]).toEqual(["Inbox/Notes.md", "Inbox/Notes 2.md", "Inbox/Notes 3.md"]);
  });

  it("is stable: two exports of the same notebook are the same bytes", () => {
    const at = new Date(2026, 11, 11, 16, 0, 0);
    const a = exportFiles(notebook).map((f) => `${f.path}\u0000${f.text}`).join("\u0001");
    const b = exportFiles([...notebook].reverse()).map((f) => `${f.path}\u0000${f.text}`).join("\u0001");
    expect(a).toBe(b);
    expect(exportZip(notebook, at).size).toBe(exportZip([...notebook].reverse(), at).size);
  });
});

describe("the archive reads back through the importer", () => {
  it("round trip: every note, folder and body survives", async () => {
    const zip = exportZip(notebook, new Date(2026, 11, 11, 16, 0, 0));
    // The reader this app already uses for a vault, on the bytes the exporter wrote.
    const entries = await readZipDirectory(zip);
    expect(entries.every((e) => e.method === 0), "stored, so any reader can open it").toBe(true);

    const reader = {
      entries: entries.map((e) => ({ path: e.name, size: e.size, mtime: e.mtime })),
      read: async (path: string) => {
        const entry = entries.find((e) => e.name === path)!;
        return new Blob([await readZipText(zip, entry)], { type: "text/markdown" });
      },
    };
    const landed: Note[] = [];
    const result = await importVault(reader, [], {
      storeFile: async () => ({ id: "f1" }),
      commit: (notes) => { landed.push(...notes); return true; },
      now: () => 1,
    });
    // The round trip is the claim, so the notes that landed are checked, not only the count.
    expect(landed.map((n) => [n.folder, n.title]).sort()).toEqual([
      ["", "Welcome"],
      ["Projects", "Launch"],
      ["Projects/2026", "Plan"],
      ["عربي", "ملاحظات"],
    ]);
    expect(landed.find((n) => n.title === "Plan")?.content).toBe("# Plan\n\n- one\n- two\n");
    expect(result.notes).toBe(4);
    expect(result.files).toBe(0);
    expect(result.hidden).toBe(0);
    expect(result.skippedFiles).toEqual([]);
  });

  it("a notebook with nothing in it is an empty archive, not an error", async () => {
    const zip = exportZip([], new Date(2026, 11, 11, 16, 0, 0));
    expect(await readZipDirectory(zip)).toEqual([]);
  });
});

describe("the zip writer itself", () => {
  it("writes bytes a reader can verify, with the right CRC", async () => {
    const encoder = new TextEncoder();
    const zip = writeZip([{ path: "a.txt", bytes: encoder.encode("hello") }], new Date(2026, 11, 11, 16, 0, 0));
    const entries = await readZipDirectory(zip);
    expect(entries).toHaveLength(1);
    expect(entries[0]).toMatchObject({ name: "a.txt", size: 5, method: 0 });
    expect(await readZipText(zip, entries[0])).toBe("hello");
  });
});
