import { describe, expect, it } from "vitest";
import {
  adoptIncoming, backlinks, contentHash, editableTitle, findByTitle, IMPORTED_COPY_MARK, migrateBrand, NOTE_CONTENT_LIMIT, NOTE_LIMIT, safeFileName,
  sanitizeFolders, sanitizeNotes, sanitizeNotesWithReport, snippet, stripTitleHeading, textDirection, titleInBody, titleInHeader, uid, uniqueTitle, withoutTitleHeading,
  type Note,
} from "./notes";
import { linkTargets } from "./links";

const mk = (over: Partial<Note> = {}): Note => ({ id: "a1", title: "Ideas", folder: "", content: "", created: 1, updated: 1, ...over });

describe("links", () => {
  it("finds plain, aliased and heading links", () => {
    expect(linkTargets("see [[Ideas]] and [[Reading list|books]] and [[Projects#Now]]")).toEqual(["Ideas", "Reading list", "Projects"]);
  });

  it("finds Arabic link targets", () => {
    expect(linkTargets("شوف [[مشروع جديد]] كمان")).toEqual(["مشروع جديد"]);
  });

  it("ignores a link broken across lines", () => {
    expect(linkTargets("[[not\na link]]")).toEqual([]);
  });

  it("ignores single brackets and plain text", () => {
    expect(linkTargets("[not a link](https://example.com) and [x]")).toEqual([]);
  });
});

describe("findByTitle", () => {
  const notes = [mk({ id: "a1", title: "Ideas" }), mk({ id: "b2", title: "مشروع" })];

  it("matches case-insensitively and ignores surrounding spaces", () => {
    expect(findByTitle(notes, "  ideas ")?.id).toBe("a1");
    expect(findByTitle(notes, "مشروع")?.id).toBe("b2");
  });

  it("returns nothing when there is no match", () => {
    expect(findByTitle(notes, "nothing")).toBeUndefined();
  });
});

describe("backlinks", () => {
  it("lists the notes that link to a note, and not the note itself", () => {
    const target = mk({ id: "a1", title: "Ideas" });
    const linker = mk({ id: "b2", title: "Reading list", content: "back to [[Ideas]]" });
    const selfLinker = mk({ id: "a1", title: "Ideas", content: "[[Ideas]]" });
    expect(backlinks([target, linker, selfLinker], target).map((n) => n.id)).toEqual(["b2"]);
  });

  it("is case-insensitive", () => {
    const target = mk({ id: "a1", title: "Ideas" });
    const linker = mk({ id: "b2", title: "X", content: "[[ideas]]" });
    expect(backlinks([target, linker], target)).toHaveLength(1);
  });

  it("lists a note that embeds the target, once, however many times it embeds it", () => {
    const target = mk({ id: "a1", title: "Ideas" });
    const embedder = mk({ id: "b2", title: "Hub", content: "![[Ideas]]\n\nand again ![[Ideas]]" });
    const both = mk({ id: "c3", title: "Both", content: "![[Ideas]] and [[Ideas]]" });
    expect(backlinks([target, embedder, both], target).map((n) => n.id)).toEqual(["b2", "c3"]);
  });
});

describe("uniqueTitle", () => {
  it("counts up until the title is free", () => {
    const notes = [mk({ title: "Ideas" }), mk({ id: "b2", title: "Ideas 2" })];
    expect(uniqueTitle(notes, "Ideas")).toBe("Ideas 3");
    expect(uniqueTitle(notes, "Fresh")).toBe("Fresh");
  });
});

describe("snippet", () => {
  it("shows the words around the match and collapses whitespace", () => {
    const text = "a long line of text\n\nthat mentions  needles  somewhere inside it";
    const out = snippet(text, "needle", 40);
    expect(out).toContain("needle");
    expect(out).not.toContain("\n");
  });

  it("falls back to the start when the query is not in the body", () => {
    expect(snippet("short body", "zzz", 5)).toBe("short");
  });
});

describe("sanitizeNotes", () => {
  it("keeps a valid note and copies only known fields", () => {
    const [n] = sanitizeNotes([{ id: "abcd1234", title: "Ideas", folder: "Projects", content: "hello", created: 5, updated: 6, admin: true, evil: "<script>" }]);
    expect(n).toEqual({ id: "abcd1234", title: "Ideas", folder: "Projects", content: "hello", created: 5, updated: 6 });
    expect("admin" in n).toBe(false);
  });

  it("keeps an Arabic title and content", () => {
    const [n] = sanitizeNotes([{ id: "abcd1234", title: "ملاحظة بالعربي", content: "نص عربي" }]);
    expect(n.title).toBe("ملاحظة بالعربي");
    expect(n.content).toBe("نص عربي");
  });

  it("drops entries without a usable id or title", () => {
    expect(sanitizeNotes([{ title: "no id" }, { id: "abcd1234" }, { id: "has space", title: "x" }, null, "string", 42])).toEqual([]);
  });

  it("drops duplicate ids", () => {
    expect(sanitizeNotes([{ id: "abcd1234", title: "one" }, { id: "abcd1234", title: "two" }])).toHaveLength(1);
  });

  it("strips control characters from the title and caps its length", () => {
    const [n] = sanitizeNotes([{ id: "abcd1234", title: `a\u0000b${"x".repeat(500)}` }]);
    expect(n.title.startsWith("a b")).toBe(true);
    expect(n.title.length).toBeLessThanOrEqual(200);
  });

  it("normalises folders and keeps an oversized note whole", () => {
    const [n] = sanitizeNotes([{ id: "abcd1234", title: "t", folder: "Work\\\\Deep// Notes ", content: "x".repeat(2_000_010) }]);
    expect(n.folder).toBe("Work/Deep/Notes");
    // a load never shortens a note: an oversized record comes back whole
    expect(n.content.length).toBe(2_000_010);
  });

  it("replaces a non-numeric date with the current time", () => {
    const [n] = sanitizeNotes([{ id: "abcd1234", title: "t", created: "yesterday", updated: NaN }]);
    expect(typeof n.created).toBe("number");
    expect(Number.isFinite(n.updated)).toBe(true);
  });

  it("returns nothing for data that is not a list", () => {
    expect(sanitizeNotes({ notes: [] })).toEqual([]);
    expect(sanitizeNotes("[]")).toEqual([]);
    expect(sanitizeNotes(undefined)).toEqual([]);
  });

  it("stops at 5000 notes", () => {
    const many = Array.from({ length: 5100 }, (_, i) => ({ id: `id${i.toString().padStart(6, "0")}`, title: `n${i}` }));
    expect(sanitizeNotes(many)).toHaveLength(5000);
  });
});

describe("sanitizeFolders", () => {
  it("cleans, de-duplicates and drops empties", () => {
    expect(sanitizeFolders(["Work", "Work", " Work ", "", "  ", "A/B", null, 7])).toEqual(["Work", "A/B"]);
  });

  it("returns nothing for data that is not a list", () => {
    expect(sanitizeFolders("Work")).toEqual([]);
  });
});

describe("safeFileName", () => {
  it("removes characters a phone file system refuses", () => {
    expect(safeFileName('a/b\\c:d*e?f"g<h>i|j')).toBe("a_b_c_d_e_f_g_h_i_j");
  });

  it("keeps Arabic and falls back to a name when empty", () => {
    expect(safeFileName("ملاحظة")).toBe("ملاحظة");
    expect(safeFileName("///")).toBe("___");
    expect(safeFileName("")).toBe("note");
  });

  it("caps the length", () => {
    expect(safeFileName("x".repeat(300)).length).toBe(100);
  });
});

describe("uid", () => {
  it("is different each time and usable as an id", () => {
    const a = uid(), b = uid();
    expect(a).not.toBe(b);
    expect(a).toMatch(/^[a-z0-9]{4,32}$/);
  });
});

describe("migrateBrand", () => {
  it("renames the old seeded welcome note and the links to it", () => {
    const notes = [
      mk({ id: "aaaa1111", title: "Welcome to MDCraft", content: "# Welcome to MDCraft\n\nhello" }),
      mk({ id: "bbbb2222", title: "Ideas", content: "back to [[Welcome to MDCraft]] and [[Welcome to MDCraft|home]]" }),
    ];
    const out = migrateBrand(notes);
    expect(out[0].title).toBe("Welcome to MindCraft");
    expect(out[0].content.startsWith("# Welcome to MindCraft")).toBe(true);
    expect(out[1].content).toContain("[[Welcome to MindCraft]]");
    expect(out[1].content).toContain("[[Welcome to MindCraft|home]]");
  });

  it("does nothing when the new note already exists", () => {
    const notes = [mk({ id: "aaaa1111", title: "Welcome to MDCraft" }), mk({ id: "bbbb2222", title: "Welcome to MindCraft" })];
    expect(migrateBrand(notes)).toBe(notes);
  });

  it("does nothing when there is no old note", () => {
    const notes = [mk({ id: "aaaa1111", title: "Ideas" })];
    expect(migrateBrand(notes)).toBe(notes);
  });
});

describe("new note title", () => {
  it("opens a fresh note with an empty field, so a typed title replaces the placeholder", () => {
    expect(editableTitle("Untitled", "# Untitled\n\n")).toBe("");
    expect(editableTitle("Untitled 2", "# Untitled 2\n\n")).toBe("");
  });

  it("keeps a title the user actually wrote", () => {
    expect(editableTitle("Shopping", "# Shopping\n\n")).toBe("Shopping");
    expect(editableTitle("Untitled", "# Untitled\n\nfirst line the user typed")).toBe("Untitled");
  });
});

describe("what a note list refuses, and why", () => {
  it("names every reason instead of quietly returning fewer notes", () => {
    const raw = [
      { id: "aaaa1111", title: "kept", content: "" },
      "not a note",
      { id: "bad id!", title: "x" },
      { id: "bbbb2222", title: "   " },
      { id: "aaaa1111", title: "duplicate" },
    ];
    const { notes, skips, total } = sanitizeNotesWithReport(raw);
    expect(total).toBe(5);
    expect(notes.map((n) => n.title)).toEqual(["kept"]);
    expect(skips.map((s) => s.reason)).toEqual(["not an object", "bad id", "empty title", "duplicate id"]);
    expect(skips.map((s) => s.index)).toEqual([1, 2, 3, 4]);
  });

  it("counts the notes past the limit instead of dropping them silently", () => {
    const raw = Array.from({ length: NOTE_LIMIT + 2 }, (_, i) => ({ id: `note${String(i).padStart(4, "0")}`, title: `n${i}` }));
    const { notes, skips } = sanitizeNotesWithReport(raw);
    expect(notes).toHaveLength(NOTE_LIMIT);
    expect(skips).toHaveLength(2);
    expect(skips.every((s) => s.reason === "over the limit")).toBe(true);
  });
});

describe("a note the app cannot hold", () => {
  it("is refused by name on import instead of being shortened", () => {
    const big = { id: "abcd1234", title: "huge", content: "x".repeat(NOTE_CONTENT_LIMIT + 5) };
    const small = { id: "bbbb2222", title: "fine", content: "ok" };
    const { notes, skips } = sanitizeNotesWithReport([big, small], { refuseOversized: true });
    expect(notes.map((n) => n.title)).toEqual(["fine"]);
    expect(skips).toEqual([{ index: 0, reason: "content too large", title: "huge", size: NOTE_CONTENT_LIMIT + 5 }]);
  });

  it("is kept whole on load, so reading cannot shorten what is stored", () => {
    const big = { id: "abcd1234", title: "huge", content: "x".repeat(NOTE_CONTENT_LIMIT + 5) };
    const { notes, skips } = sanitizeNotesWithReport([big]);
    expect(skips).toEqual([]);
    expect(notes[0].content.length).toBe(NOTE_CONTENT_LIMIT + 5);
  });
});

describe("importing a backup that holds a note this device already has", () => {
  it("keeps the local note as it is and adds the incoming one as a marked copy under a new id", () => {
    const local = [mk({ id: "a1", title: "Ideas", content: "# Ideas\n\nwritten on the phone" })];
    const incoming = [mk({ id: "a1", title: "Ideas", content: "# Ideas\n\nwritten in the file" })];
    const { added, keptBoth } = adoptIncoming(local, incoming, 99);
    expect(keptBoth).toHaveLength(1);
    expect(added).toHaveLength(1);
    expect(added[0].id).not.toBe("a1");
    expect(added[0].content).toBe("# Ideas\n\nwritten in the file");
    expect(added[0].title).toContain(IMPORTED_COPY_MARK);
    expect(added[0].updated).toBe(99);
    expect(local[0]).toEqual(mk({ id: "a1", title: "Ideas", content: "# Ideas\n\nwritten on the phone" }));
  });

  it("adopts a note whose id is new without renaming or renumbering it", () => {
    const local = [mk({ id: "a1", title: "Ideas" })];
    const incoming = [mk({ id: "b2", title: "Ideas", content: "from the file" })];
    const { added, keptBoth } = adoptIncoming(local, incoming, 99);
    expect(keptBoth).toHaveLength(0);
    expect(added).toEqual([incoming[0]]);
  });

  it("gives each collided note its own id and a distinct marked title", () => {
    const local = [mk({ id: "a1", title: "Ideas", content: "on the phone" })];
    const incoming = [mk({ id: "a1", title: "Ideas", content: "first" }), mk({ id: "a1", title: "Ideas", content: "second" })];
    const { added, keptBoth } = adoptIncoming(local, incoming, 99);
    expect(keptBoth).toHaveLength(2);
    expect(new Set(added.map((n) => n.id)).size).toBe(2);
    expect(added.every((n) => n.id !== "a1")).toBe(true);
    expect(new Set(added.map((n) => n.title)).size).toBe(2);
    expect(added.every((n) => n.title.includes(IMPORTED_COPY_MARK))).toBe(true);
  });

  it("keeps a file that lists one id twice at two notes however many times it is imported", () => {
    // the tester's probe, at the level it failed: a file with id X twice, imported three times
    const file = [mk({ id: "a1", title: "X", content: "one" }), mk({ id: "a1", title: "X", content: "two" })];
    let device: Note[] = [];
    const counts: number[] = [];
    for (let i = 0; i < 3; i++) {
      const { added } = adoptIncoming(device, file, 99 + i);
      device = [...added, ...device];
      counts.push(device.length);
    }
    expect(counts).toEqual([2, 2, 2]);
    expect(device.filter((n) => n.title === "X (imported copy)")).toHaveLength(1);
    expect(new Set(device.map((n) => n.id)).size).toBe(2);
  });

  it("names a new copy against the device, not only against the file", () => {
    const local = [
      mk({ id: "a1", title: "X", content: "on the phone" }),
      mk({ id: "b2", title: "X (imported copy)", content: "an older copy the person kept" }),
    ];
    const { added } = adoptIncoming(local, [mk({ id: "a1", title: "X", content: "from the file" })], 99);
    expect(added).toHaveLength(1);
    expect(added[0].title).toBe("X (imported copy) 2");
  });

  it("importing the same file twice does not add a second copy", () => {
    const local = [mk({ id: "a1", title: "Ideas", content: "phone version" })];
    const incoming = [mk({ id: "a1", title: "Ideas", content: "file version" })];
    const first = adoptIncoming(local, incoming, 99);
    const afterFirst = [...local, ...first.added];
    const second = adoptIncoming(afterFirst, incoming, 100);
    expect(first.added).toHaveLength(1);
    expect(second.added).toHaveLength(0);
    expect(second.keptBoth).toHaveLength(0);
    expect(second.alreadyImported).toBe(1);
    expect(first.alreadyImported).toBe(0);
    expect(afterFirst).toHaveLength(2);
  });

  it("keeps the copy marked as a copy of that note when it is stored and read back", () => {
    const local = [mk({ id: "a1", title: "Ideas", content: "phone version" })];
    const { added } = adoptIncoming(local, [mk({ id: "a1", title: "Ideas", content: "file version" })], 99);
    expect(added[0].importedFrom).toBe("a1");
    expect(sanitizeNotes([added[0]])[0].importedFrom).toBe("a1");
    expect(sanitizeNotes([{ ...added[0], importedFrom: "../../etc" }])[0].importedFrom).toBeUndefined();
  });

  it("does not add a second copy when the kept copy was edited or renamed since", () => {
    const local = [mk({ id: "a1", title: "Ideas", content: "phone version" })];
    const incoming = [mk({ id: "a1", title: "Ideas", content: "file version" })];
    const first = adoptIncoming(local, incoming, 99);
    const edited = { ...first.added[0], title: "Ideas, my notes", content: "file version plus what I typed" };
    const renamedOnly = { ...first.added[0], title: "Renamed", content: "file version" };
    expect(adoptIncoming([...local, edited], incoming, 100).added).toHaveLength(0);
    expect(adoptIncoming([...local, renamedOnly], incoming, 100).added).toHaveLength(0);
  });

  it("still adds a copy when the file itself changed, even under the same note id", () => {
    const local = [mk({ id: "a1", title: "Ideas", content: "phone version" })];
    const first = adoptIncoming(local, [mk({ id: "a1", title: "Ideas", content: "file version" })], 99);
    const changedFile = [mk({ id: "a1", title: "Ideas", content: "file version, edited later" })];
    const second = adoptIncoming([...local, ...first.added], changedFile, 100);
    expect(second.added).toHaveLength(1);
    expect(second.added[0].content).toBe("file version, edited later");
  });

  it("keeps the recorded hash across a reload and rejects a malformed one", () => {
    const local = [mk({ id: "a1", title: "Ideas", content: "phone version" })];
    const { added } = adoptIncoming(local, [mk({ id: "a1", title: "Ideas", content: "file version" })], 99);
    expect(added[0].importedHash).toBe(contentHash("file version"));
    expect(sanitizeNotes([added[0]])[0].importedHash).toBe(contentHash("file version"));
    expect(sanitizeNotes([{ ...added[0], importedHash: "not a hash" }])[0].importedHash).toBeUndefined();
  });

  it("hashes text with SHA-256, matching the published vectors", () => {
    expect(contentHash("")).toBe("e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855");
    expect(contentHash("abc")).toBe("ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad");
    expect(contentHash("The quick brown fox jumps over the lazy dog")).toBe(
      "d7a8fbb307d7809469ca9abcb0082e4f8d5651e46d3cdb762d02d0bf37c9e592",
    );
    expect(contentHash("عربي ونص")).toMatch(/^[0-9a-f]{64}$/);
  });

  it("keys a kept copy on the hash and the length of the incoming text", () => {
    const local = [mk({ id: "a1", title: "Ideas", content: "phone version" })];
    const { added } = adoptIncoming(local, [mk({ id: "a1", title: "Ideas", content: "file version" })], 99);
    expect(added[0].importedHash).toBe(contentHash("file version"));
    expect(added[0].importedLength).toBe("file version".length);
    expect(sanitizeNotes([added[0]])[0].importedLength).toBe("file version".length);
    expect(sanitizeNotes([{ ...added[0], importedLength: -1 }])[0].importedLength).toBeUndefined();
    expect(sanitizeNotes([{ ...added[0], importedLength: 1.5 }])[0].importedLength).toBeUndefined();
  });
});

describe("a repeated id inside one file", () => {
  it("keeps a note the file lists twice only when the import asks for it", () => {
    const raw = [
      { id: "note1", title: "Ideas", content: "first" },
      { id: "note1", title: "Ideas", content: "second" },
    ];
    const load = sanitizeNotesWithReport(raw);
    expect(load.notes).toHaveLength(1);
    expect(load.skips.map((x) => x.reason)).toEqual(["duplicate id"]);
    expect(load.keptCopies).toHaveLength(0);

    const imported = sanitizeNotesWithReport(raw, { keepDuplicateIds: true });
    // the parse keeps the record exactly as the file wrote it and reports it; the import decides the
    // copy's id and title against the device, because a fresh id here made every re-import a new note
    expect(imported.notes).toHaveLength(2);
    expect(imported.skips).toHaveLength(0);
    expect(imported.notes.map((n) => n.id)).toEqual(["note1", "note1"]);
    expect(imported.notes[1].content).toBe("second");
    expect(imported.notes[1].title).toBe("Ideas");
    expect(imported.keptCopies).toEqual([{ title: "Ideas" }]);
  });
});

describe("what an import says about a note the file listed twice", () => {
  it("counts it as added once, not as something imported before", () => {
    const file = [mk({ id: "a1", title: "Ideas", content: "same" }), mk({ id: "a1", title: "Ideas", content: "same" })];
    const first = adoptIncoming([], file, 99);
    expect(first.added).toHaveLength(1);
    expect(first.repeatedInFile).toEqual([{ id: "a1", title: "Ideas", times: 2 }]);
    expect(first.alreadyImported).toBe(0);

    const again = adoptIncoming(first.added, file, 100);
    expect(again.added).toHaveLength(0);
    expect(again.repeatedInFile).toEqual([]);
    expect(again.alreadyImported).toBe(1);
  });
});

describe("a note the file listed three times", () => {
  it("says the one note was listed three times, not that three notes were", () => {
    const one = mk({ id: "a1", title: "Ideas", content: "same" });
    const out = adoptIncoming([], [one, one, one], 99);
    expect(out.added).toHaveLength(1);
    expect(out.repeatedInFile).toEqual([{ id: "a1", title: "Ideas", times: 3 }]);
    expect(out.alreadyImported).toBe(0);
  });

  it("counts each note separately when the file repeats two different notes", () => {
    const a = mk({ id: "a1", title: "Ideas", content: "a" });
    const b = mk({ id: "b2", title: "Plans", content: "b" });
    const out = adoptIncoming([], [a, b, a, b], 99);
    expect(out.added).toHaveLength(2);
    expect(out.repeatedInFile).toEqual([{ id: "a1", title: "Ideas", times: 2 }, { id: "b2", title: "Plans", times: 2 }]);
  });
});

describe("what an import says about a collision", () => {
  it("says whether a collision came from the device or from inside the file", () => {
    const file = [mk({ id: "a1", title: "X", content: "one" }), mk({ id: "a1", title: "X", content: "two" })];
    const empty = adoptIncoming([], file, 99);
    expect(empty.keptBoth).toHaveLength(0);
    expect(empty.keptFileCopies).toHaveLength(1);

    const local = [mk({ id: "a1", title: "X", content: "on the phone" })];
    const one = adoptIncoming(local, [mk({ id: "a1", title: "X", content: "one" })], 99);
    expect(one.keptBoth).toHaveLength(1);
    expect(one.keptFileCopies).toHaveLength(0);
  });

  it("puts a copy back from the trash instead of adding a second one or doing nothing", () => {
    const local = [mk({ id: "a1", title: "X", content: "on the phone" })];
    const first = adoptIncoming(local, [mk({ id: "a1", title: "X", content: "from the file" })], 99);
    const trashed = { ...first.added[0], deletedAt: 500 };
    const again = adoptIncoming([...local, trashed], [mk({ id: "a1", title: "X", content: "from the file" })], 100);
    expect(again.added).toHaveLength(0);
    expect(again.restored).toHaveLength(1);
    expect(again.restored[0].id).toBe(trashed.id);
    expect(again.restored[0].deletedAt).toBeUndefined();
    expect(again.alreadyImported).toBe(0);
  });

  it("puts a renamed trashed note back, because the id and the text are what identify it", () => {
    const local = [mk({ id: "a1", title: "Shopping", content: "milk", deletedAt: 500 })];
    const out = adoptIncoming(local, [mk({ id: "a1", title: "Groceries", content: "milk" })], 100);
    expect(out.added).toHaveLength(0);
    expect(out.restored).toHaveLength(1);
    expect(out.restored[0].id).toBe("a1");
    expect(out.restored[0].deletedAt).toBeUndefined();
    expect(out.alreadyImported).toBe(0);
  });

  it("does not put a trashed note back when its text has changed", () => {
    const local = [mk({ id: "a1", title: "X", content: "edited on this phone", deletedAt: 500 })];
    const out = adoptIncoming(local, [mk({ id: "a1", title: "X", content: "from the file" })], 100);
    expect(out.restored).toHaveLength(0);
    expect(out.added).toHaveLength(1);
    expect(out.keptBoth).toHaveLength(1);
  });

  it("puts a trashed note back when the file has the same note by id", () => {
    const local = [mk({ id: "a1", title: "X", content: "same text", deletedAt: 500 })];
    const out = adoptIncoming(local, [mk({ id: "a1", title: "X", content: "same text" })], 100);
    expect(out.added).toHaveLength(0);
    expect(out.restored).toHaveLength(1);
    expect(out.restored[0].deletedAt).toBeUndefined();
  });
});

describe("the body under a title", () => {
  it("drops the heading that repeats the title, and only that one", () => {
    expect(withoutTitleHeading("Shopping", "# Shopping\n\nmilk\n")).toBe("milk\n");
    expect(withoutTitleHeading("Shopping", "# Shopping\r\n\r\nmilk")).toBe("milk");
    expect(withoutTitleHeading("Shopping", "# Other\n\nmilk")).toBe("# Other\n\nmilk");
    expect(withoutTitleHeading("Shopping", "milk\n\n# Shopping\n")).toBe("milk\n\n# Shopping\n");
    expect(withoutTitleHeading("Shopping", "\uFEFF#  shopping \n\nmilk")).toBe("milk");
    expect(withoutTitleHeading("Untitled", "# Untitled\n\n")).toBe("");
    // A note that is only its heading: no line ending after the title line, and the line is still the title.
    expect(withoutTitleHeading("Shopping", "# Shopping")).toBe("");
    expect(withoutTitleHeading("Shopping", "# Shopping   ")).toBe("");
    expect(withoutTitleHeading("Shopping", "# Other")).toBe("# Other");
    // The length the cut took is what puts a task box's marker offset back into the note: a body offset plus
    // what was removed is the note offset, and the box would flip the wrong characters without it.
    for (const [title, content] of [
      ["Shopping", "# Shopping\n\nmilk\n"],
      ["Shopping", "# Shopping\r\n\r\nmilk"],
      ["Shopping", "\uFEFF#  shopping \n\n- [ ] milk"],
      ["Shopping", "# Other\n\nmilk"],
      ["Untitled", "# Untitled\n\n"],
    ] as const) {
      const cut = stripTitleHeading(title, content);
      expect(cut.body).toBe(withoutTitleHeading(title, content));
      expect(content.slice(cut.removed)).toBe(cut.body);
    }
  });
});

describe("the title renders exactly once", () => {
  const cases = [
    { name: "a source that starts with its own name", title: "Shopping", content: "# Shopping\n\nmilk" },
    { name: "a source that starts with something else", title: "Shopping", content: "# Recipes\n\nmilk" },
    { name: "a source with no heading at all", title: "Shopping", content: "milk" },
  ];
  for (const c of cases) {
    for (const mode of ["list", "read", "edit"] as const) {
      it(`${c.name}, in ${mode}`, () => {
        const shown = Number(titleInHeader(mode, c.title, c.content)) + Number(titleInBody(mode, c.title, c.content));
        expect(shown).toBe(1);
      });
    }
  }
});

describe("the direction a title reads in", () => {
  it("follows the first strong character", () => {
    expect(textDirection("قائمة القراءة")).toBe("rtl");
    expect(textDirection("Reading list")).toBe("ltr");
    expect(textDirection("2026")).toBe("ltr");
    expect(textDirection("Project قائمة")).toBe("ltr");
    expect(textDirection("قائمة Project")).toBe("rtl");
    expect(textDirection("")).toBe("ltr");
  });
});
