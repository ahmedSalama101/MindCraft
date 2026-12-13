import { describe, expect, it } from "vitest";
import type { Note } from "./notes";
import { exportFiles, exportPath, exportWithAttachments, exportZip } from "./vault-export";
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

describe("pictures leave with the note that references them", () => {
  const withPicture: Note[] = [
    note({ id: "n1", title: "Trip", folder: "Travel", content: "# Trip\n\n![the sea](attach:a1)\n\nand a link to [the map](attach:a2)\n" }),
    note({ id: "n2", title: "Other", content: "# Other\n\nno pictures here\n" }),
  ];
  const files = [
    { id: "a1", name: "sea.jpg" },
    { id: "a2", name: "map.png" },
    { id: "a3", name: "orphan.png" },
  ];

  it("writes each referenced file once, under attachments/, and points the note at it", () => {
    const { files: out, attachments } = exportWithAttachments(withPicture, files);
    expect(attachments.map((a) => a.path).sort()).toEqual(["attachments/map.png", "attachments/sea.jpg"]);
    expect(out.find((f) => f.path === "Travel/Trip.md")?.text).toBe(
      "# Trip\n\n![the sea](attachments/sea.jpg)\n\nand a link to [the map](attachments/map.png)\n",
    );
    // An orphan in the store is not part of the notebook.
    expect(attachments.some((a) => a.id === "a3")).toBe(false);
  });

  it("numbers two files that share a name instead of overwriting one", () => {
    const two = [{ id: "b1", name: "shot.png" }, { id: "b2", name: "shot.png" }];
    const notes = [note({ id: "n", title: "Both", content: "![a](attach:b1) ![b](attach:b2)" })];
    const { files: out, attachments } = exportWithAttachments(notes, two);
    expect(attachments.map((a) => a.path)).toEqual(["attachments/shot.png", "attachments/shot 2.png"]);
    expect(out[0].text).toBe("![a](attachments/shot.png) ![b](attachments/shot 2.png)");
  });

  it("leaves a reference to a file the store no longer has exactly as it was", () => {
    const notes = [note({ id: "n", title: "Gone", content: "![missing](attach:zzz)" })];
    const { files: out, attachments } = exportWithAttachments(notes, []);
    expect(out[0].text).toBe("![missing](attach:zzz)");
    expect(attachments).toEqual([]);
  });

  it("round trip: the picture is attached to the note again", async () => {
    const { files: out, attachments } = exportWithAttachments(withPicture, files);
    const encoder = new TextEncoder();
    const zip = writeZip([
      ...out.map((f) => ({ path: f.path, bytes: encoder.encode(f.text) })),
      // Real bytes for the two files, so the importer reads them like a vault's own pictures.
      ...attachments.map((a) => ({ path: a.path, bytes: new Uint8Array([137, 80, 78, 71]) })),
    ], new Date(2026, 11, 11, 16, 0, 0));

    const entries = await readZipDirectory(zip);
    const stored: string[] = [];
    const landed: Note[] = [];
    const result = await importVault(
      {
        entries: entries.map((e) => ({ path: e.name, size: e.size, mtime: e.mtime })),
        read: async (path: string) => new Blob([await readZipText(zip, entries.find((e) => e.name === path)!)], { type: "image/png" }),
      },
      [],
      {
        storeFile: async (_blob, name) => { stored.push(name); return { id: `stored${stored.length}` }; },
        commit: (notes) => { landed.push(...notes); return true; },
        now: () => 1,
      },
    );
    expect(result.files).toBe(2);
    expect(stored.sort()).toEqual(["map.png", "sea.jpg"]);
    const trip = landed.find((n) => n.title === "Trip");
    // The importer rewrites the path back into its own reference, with the id the store gave it.
    expect(trip?.content).toContain("(attach:stored");
  });
});
