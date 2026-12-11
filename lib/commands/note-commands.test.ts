import { describe, expect, it } from "vitest";
import type { Note } from "@/lib/notes";
import { createHistory, record } from "./history";
import { createRegistry, redoLast, undoLast } from "./registry";
import { isDeleted } from "@/lib/notes";
import {
  appendCapture, appendToNote, createFolder, createNote, deleteNote, duplicateNote, favouriteNote, fromTemplate, insertText, vaultImport,
  moveNote, noteCommands, prefixLine, renameNote, replaceAcrossNotes, replaceAllInNote, replaceInNote, restoreFromTrash,
  textEdit, toggleFavourite, wrapSelection,
} from "./note-commands";
import type { CommandCall, NotesState } from "./types";

const mk = (over: Partial<Note> = {}): Note => ({ id: "a1", title: "Alpha", folder: "", content: "# Alpha\n\nhello world", created: 1, updated: 1, ...over });

const alpha = mk();
const beta = mk({ id: "b2", title: "Beta", folder: "Projects", content: "see [[Alpha]] and [[Alpha|first]]" });
const template = mk({ id: "t9", title: "Template", folder: "Templates", content: "# Template\n\n## When to use\n" });
const base = (): NotesState => ({ notes: [alpha, beta, template], folders: ["Projects", "Templates"] });

/** The link rule the command layer is told to use. This test injects a naive one on purpose: the
 *  command owns no link parsing, and the real rule (with its code-span mask) belongs to lib/links.ts on
 *  PR #26. What is asserted here is that the command calls the injected function at all, and that undo
 *  puts every byte back. */
const renameLinks = (content: string, oldTitle: string, newTitle: string) =>
  content.replace(/\[\[([^\]|\n]+)(\|[^\]\n]+)?\]\]/g, (whole, target: string, alias?: string) =>
    target.trim().toLowerCase() === oldTitle.trim().toLowerCase() ? `[[${newTitle}${alias ?? ""}]]` : whole);

const registry = createRegistry<NotesState>(noteCommands<NotesState>({ renameLinks }));

/** The same commands with the trash's own definition of a live note, which is what the app passes. */
const liveRegistry = createRegistry<NotesState>(noteCommands<NotesState>({ renameLinks, isLive: (n) => !isDeleted(n) }));

const dispatch = (state: NotesState, call: CommandCall) => {
  const out = registry.dispatch(state, call);
  if (!out.ok) throw new Error(`expected ${call.id} to apply: ${out.reason}`);
  return out;
};

/** Applies a call, then undoes it, and returns both states so a test can compare bytes. */
const roundTrip = (state: NotesState, call: CommandCall) => {
  const applied = dispatch(state, call);
  const history = record(createHistory(), applied.entry);
  const undone = undoLast(registry, history, applied.state);
  if (!undone.ok) throw new Error(`expected ${call.id} to undo: ${undone.reason}`);
  return { applied: applied.state, undone: undone.state, history: undone.history };
};

describe("note.duplicate", () => {
  it("copies the note under a new id, with its own title and timestamps", () => {
    const out = dispatch(base(), duplicateNote({ noteId: "a1", id: "d4", at: 700 }));
    const copy = out.state.notes[0];
    expect(copy.id).toBe("d4");
    expect(copy.title).toBe("Alpha copy");
    expect(copy.content).toBe(alpha.content);
    expect(copy.folder).toBe("");
    expect(copy.created).toBe(700);
    expect(copy.updated).toBe(700);
  });

  it("makes the copy's title unique when one is already taken", () => {
    const taken: NotesState = { ...base(), notes: [...base().notes, mk({ id: "x1", title: "Alpha copy" })] };
    const out = dispatch(taken, duplicateNote({ noteId: "a1", id: "d4", at: 700 }));
    expect(out.state.notes[0].title).toBe("Alpha copy 2");
  });

  it("keeps the folder, so the copy lands beside the note it came from", () => {
    const out = dispatch(base(), duplicateNote({ noteId: "b2", id: "d4", at: 700 }));
    expect(out.state.notes[0].folder).toBe("Projects");
  });

  it("is one history step, and undo removes only the copy", () => {
    const before = base();
    const { applied, undone } = roundTrip(before, duplicateNote({ noteId: "a1", id: "d4", at: 700 }));
    expect(applied.notes).toHaveLength(before.notes.length + 1);
    expect(JSON.stringify(undone)).toBe(JSON.stringify(before));
  });

  it("refuses a note that is in the trash", () => {
    const trashed: NotesState = { ...base(), notes: base().notes.map((n) => (n.id === "a1" ? { ...n, deletedAt: 5 } : n)) };
    const out = liveRegistry.dispatch(trashed, duplicateNote({ noteId: "a1", id: "d4", at: 700 }));
    expect(out.ok).toBe(false);
    if (out.ok) return;
    expect(out.reason).toMatch(/Trash/);
  });

  it("refuses an id that is already here", () => {
    expect(registry.dispatch(base(), duplicateNote({ noteId: "a1", id: "b2", at: 700 })).ok).toBe(false);
  });
});

describe("note.create", () => {
  it("puts the new note first, with the heading seeded from the title", () => {
    const out = dispatch(base(), createNote({ id: "c3", title: "Gamma", at: 100 }));
    expect(out.state.notes[0].id).toBe("c3");
    expect(out.state.notes[0].content).toBe("# Gamma\n\n");
    expect(out.state.notes[0].created).toBe(100);
  });

  it("makes the title unique instead of refusing a duplicate", () => {
    const out = dispatch(base(), createNote({ id: "c3", title: "alpha", at: 100 }));
    expect(out.state.notes[0].title).toBe("alpha 2");
  });

  it("refuses an id that is already here", () => {
    const out = registry.dispatch(base(), createNote({ id: "a1", title: "Other", at: 100 }));
    expect(out.ok).toBe(false);
  });

  it("refuses an empty title", () => {
    const out = registry.dispatch(base(), createNote({ id: "c3", title: "   ", at: 100 }));
    expect(out.ok).toBe(false);
  });

  it("undoes by removing the note it created, and nothing else", () => {
    const before = base();
    const { undone } = roundTrip(before, createNote({ id: "c3", title: "Gamma", at: 100 }));
    expect(JSON.stringify(undone)).toBe(JSON.stringify(before));
  });

  it("refuses to undo a creation whose note has been edited since", () => {
    const applied = dispatch(base(), createNote({ id: "c3", title: "Gamma", at: 100 }));
    const history = record(createHistory(), applied.entry);
    const edited: NotesState = { ...applied.state, notes: applied.state.notes.map((n) => (n.id === "c3" ? { ...n, content: "# Gamma\n\nwritten later" } : n)) };
    const out = undoLast(registry, history, edited);
    expect(out.ok).toBe(false);
    if (out.ok) return;
    expect(out.reason).toMatch(/changed after that step/);
    expect(edited.notes.some((n) => n.id === "c3")).toBe(true);
  });
});

describe("text.edit", () => {
  it("replaces the body and bumps the timestamp", () => {
    const out = dispatch(base(), textEdit({ noteId: "a1", content: "new", at: 50 }));
    expect(out.state.notes[0]).toMatchObject({ content: "new", updated: 50 });
  });

  it("accepts an empty body", () => {
    const out = dispatch(base(), textEdit({ noteId: "a1", content: "", at: 50 }));
    expect(out.state.notes[0].content).toBe("");
  });

  it("undoes to the exact previous body", () => {
    const { undone } = roundTrip(base(), textEdit({ noteId: "a1", content: "new", at: 50 }));
    expect(undone.notes[0].content).toBe(alpha.content);
  });

  it("merges consecutive keystrokes into one history entry", () => {
    const first = dispatch(base(), textEdit({ noteId: "a1", content: "h", at: 1000 }));
    const h1 = record(createHistory(), first.entry);
    const second = registry.dispatch(first.state, textEdit({ noteId: "a1", content: "he", at: 1200 }));
    if (!second.ok) throw new Error(second.reason);
    const h2 = record(h1, second.entry);
    expect(h2.past).toHaveLength(1);
    const undone = undoLast(registry, h2, second.state);
    if (!undone.ok) throw new Error(undone.reason);
    expect(undone.state.notes[0].content).toBe(alpha.content);
  });
});

describe("note.rename", () => {
  it("renames the note, follows the heading, and rewrites links through the injected rule", () => {
    const out = dispatch(base(), renameNote({ noteId: "a1", title: "Alpha Prime", at: 100 }));
    const renamed = out.state.notes.find((n) => n.id === "a1");
    const linked = out.state.notes.find((n) => n.id === "b2");
    expect(renamed?.title).toBe("Alpha Prime");
    expect(renamed?.content.startsWith("# Alpha Prime")).toBe(true);
    expect(linked?.content).toBe("see [[Alpha Prime]] and [[Alpha Prime|first]]");
  });

  it("keeps the alias when it rewrites a link", () => {
    const out = dispatch(base(), renameNote({ noteId: "a1", title: "A", at: 100 }));
    expect(out.state.notes.find((n) => n.id === "b2")?.content).toContain("[[A|first]]");
  });

  it("makes the title unique when another note already has it", () => {
    const out = dispatch(base(), renameNote({ noteId: "a1", title: "Beta", at: 100 }));
    expect(out.state.notes.find((n) => n.id === "a1")?.title).toBe("Beta 2");
  });

  it("does not touch a heading that was never the title", () => {
    const custom: NotesState = { notes: [mk({ id: "a1", title: "Alpha", content: "# Something else\n\ntext" })], folders: [] };
    const out = dispatch(custom, renameNote({ noteId: "a1", title: "Beta", at: 100 }));
    expect(out.state.notes[0].content.startsWith("# Something else")).toBe(true);
  });

  it("undoes every rewritten body byte for byte", () => {
    const before = base();
    const { undone } = roundTrip(before, renameNote({ noteId: "a1", title: "Alpha Prime", at: 100 }));
    expect(JSON.stringify(undone)).toBe(JSON.stringify(before));
  });
});

describe("note.move", () => {
  it("moves the note and undoes back to the old folder", () => {
    const { applied, undone } = roundTrip(base(), moveNote({ noteId: "a1", folder: "Projects", at: 100 }));
    expect(applied.notes.find((n) => n.id === "a1")?.folder).toBe("Projects");
    expect(undone.notes.find((n) => n.id === "a1")?.folder).toBe("");
  });
});

describe("folder.create", () => {
  it("appends the folder", () => {
    const out = dispatch(base(), createFolder({ name: "Work", at: 100 }));
    expect(out.state.folders).toEqual(["Projects", "Templates", "Work"]);
  });

  it("refuses a folder that already exists", () => {
    const out = registry.dispatch(base(), createFolder({ name: "Projects", at: 100 }));
    expect(out.ok).toBe(false);
    if (out.ok) return;
    expect(out.reason).toMatch(/already a folder/);
  });

  it("undoes by restoring the folder list", () => {
    const before = base();
    const { undone } = roundTrip(before, createFolder({ name: "Work", at: 100 }));
    expect(undone.folders).toEqual(before.folders);
  });
});

describe("note.fromTemplate", () => {
  it("copies the template with the heading replaced by the new title", () => {
    const out = dispatch(base(), fromTemplate({ id: "c3", templateId: "t9", title: "Weekly plan", at: 100 }));
    const created = out.state.notes[0];
    expect(created.title).toBe("Weekly plan");
    expect(created.content.startsWith("# Weekly plan")).toBe(true);
    expect(created.content).toContain("## When to use");
  });

  it("refuses a template that is not here", () => {
    const out = registry.dispatch(base(), fromTemplate({ id: "c3", templateId: "gone", at: 100 }));
    expect(out.ok).toBe(false);
  });
});

describe("capture.append", () => {
  it("appends one list line to the end of the note", () => {
    const out = dispatch(base(), appendCapture({ noteId: "a1", text: "buy milk", at: 100 }));
    expect(out.state.notes[0].content.endsWith("\n- buy milk\n")).toBe(true);
  });

  it("trims trailing whitespace before appending", () => {
    const spaced: NotesState = { notes: [mk({ id: "a1", content: "line\n\n\n" })], folders: [] };
    const out = dispatch(spaced, appendCapture({ noteId: "a1", text: "x", at: 100 }));
    expect(out.state.notes[0].content).toBe("line\n- x\n");
  });

  it("refuses empty text", () => {
    const out = registry.dispatch(base(), appendCapture({ noteId: "a1", text: "  ", at: 100 }));
    expect(out.ok).toBe(false);
  });

  it("undoes to the previous body", () => {
    const { undone } = roundTrip(base(), appendCapture({ noteId: "a1", text: "x", at: 100 }));
    expect(undone.notes[0].content).toBe(alpha.content);
  });
});

describe("text.insert", () => {
  it("inserts at the start, the middle and the end", () => {
    const start = dispatch(base(), insertText({ noteId: "a1", index: 0, text: ">>", at: 100 }));
    expect(start.state.notes[0].content.startsWith(">># Alpha")).toBe(true);
    const end = dispatch(base(), insertText({ noteId: "a1", index: alpha.content.length, text: "!", at: 100 }));
    expect(end.state.notes[0].content.endsWith("!")).toBe(true);
  });

  it("refuses a position outside the note", () => {
    const out = registry.dispatch(base(), insertText({ noteId: "a1", index: 9999, text: "x", at: 100 }));
    expect(out.ok).toBe(false);
    if (out.ok) return;
    expect(out.reason).toMatch(/outside the note/);
  });

  it("refuses a position that is not a whole number", () => {
    const out = registry.dispatch(base(), { id: "text.insert", args: { noteId: "a1", index: 1.5, text: "x", at: 1 } });
    expect(out.ok).toBe(false);
  });
});

/** The current toolbar behaviour, copied from components/Editor.tsx:53-63 so the command is measured
 *  against the bytes the app produces today, not against an idea of them. */
const referenceWrap = (content: string, start: number, end: number, left: string, right = "", placeholder = "") => {
  const middle = content.slice(start, end) || placeholder;
  return content.slice(0, start) + left + middle + right + content.slice(end);
};
const referenceLinePrefix = (content: string, caret: number, prefix: string) => {
  const lineStart = content.lastIndexOf("\n", caret - 1) + 1;
  return content.slice(0, lineStart) + prefix + content.slice(lineStart);
};

describe("text.wrap", () => {
  const body = "hello world";

  it("wraps a selection exactly as the toolbar does", () => {
    const state: NotesState = { notes: [mk({ id: "a1", content: body })], folders: [] };
    const out = dispatch(state, wrapSelection({ noteId: "a1", start: 0, end: 5, left: "**", right: "**", at: 100 }));
    expect(out.state.notes[0].content).toBe(referenceWrap(body, 0, 5, "**", "**"));
    expect(out.state.notes[0].content).toBe("**hello** world");
  });

  it("uses the placeholder when the selection is empty", () => {
    const state: NotesState = { notes: [mk({ id: "a1", content: body })], folders: [] };
    const out = dispatch(state, wrapSelection({ noteId: "a1", start: 6, end: 6, left: "**", right: "**", placeholder: "bold", at: 100 }));
    expect(out.state.notes[0].content).toBe("hello **bold**world");
  });

  it("wraps with a two-character link marker", () => {
    const state: NotesState = { notes: [mk({ id: "a1", content: body })], folders: [] };
    const out = dispatch(state, wrapSelection({ noteId: "a1", start: 6, end: 11, left: "[[", right: "]]", at: 100 }));
    expect(out.state.notes[0].content).toBe("hello [[world]]");
  });

  it("refuses a backwards selection", () => {
    const out = registry.dispatch(base(), wrapSelection({ noteId: "a1", start: 5, end: 2, left: "*", at: 1 }));
    expect(out.ok).toBe(false);
  });

  it("undoes to the previous body", () => {
    const { undone } = roundTrip(base(), wrapSelection({ noteId: "a1", start: 0, end: 5, left: "**", right: "**", at: 100 }));
    expect(undone.notes[0].content).toBe(alpha.content);
  });
});

describe("line.prefix", () => {
  const body = "first\nsecond\nthird";

  it("prefixes the line the caret is on, exactly as the toolbar does", () => {
    const state: NotesState = { notes: [mk({ id: "a1", content: body })], folders: [] };
    for (const caret of [0, 3, 6, 8, 14, body.length]) {
      const out = dispatch(state, prefixLine({ noteId: "a1", caret, prefix: "## ", at: 100 }));
      expect(out.state.notes[0].content).toBe(referenceLinePrefix(body, caret, "## "));
    }
  });

  it("prefixes the second line when the caret is inside it", () => {
    const state: NotesState = { notes: [mk({ id: "a1", content: body })], folders: [] };
    const out = dispatch(state, prefixLine({ noteId: "a1", caret: 8, prefix: "- [ ] ", at: 100 }));
    expect(out.state.notes[0].content).toBe("first\n- [ ] second\nthird");
  });

  it("refuses a caret outside the note", () => {
    const out = registry.dispatch(base(), prefixLine({ noteId: "a1", caret: -1, prefix: "- ", at: 1 }));
    expect(out.ok).toBe(false);
  });
});

describe("the replace commands", () => {
  it("is labelled so the undo history says what happened", () => {
    const all = dispatch(base(), replaceAllInNote({ noteId: "a1", query: "world", replacement: "there", at: 1 }));
    const one = dispatch(base(), replaceInNote({ noteId: "a1", query: "world", replacement: "there", offset: 15, at: 1 }));
    expect(all.entry.label).toBe("Replace all");
    expect(one.entry.label).toBe("Replace");
  });

  it("replaces every match in the note", () => {
    const out = dispatch(base(), replaceAllInNote({ noteId: "a1", query: "l", replacement: "L", at: 1 }));
    expect(out.state.notes[0].content).toBe("# ALpha\n\nheLLo worLd");
  });

  it("replaces one match and leaves the rest", () => {
    const out = dispatch(base(), replaceInNote({ noteId: "a1", query: "l", replacement: "L", offset: 11, at: 1 }));
    expect(out.state.notes[0].content).toBe("# Alpha\n\nheLlo world");
  });

  it("refuses when there is nothing to replace, instead of recording an empty step", () => {
    const all = registry.dispatch(base(), replaceAllInNote({ noteId: "a1", query: "zzz", replacement: "x", at: 1 }));
    expect(all.ok).toBe(false);
    if (all.ok) return;
    expect(all.reason).toMatch(/nothing to replace/);
    // offset 4 is the "p" of "Alpha": no match starts there, so the call refuses rather than replacing a
    // nearby one.
    const one = registry.dispatch(base(), replaceInNote({ noteId: "a1", query: "l", replacement: "x", offset: 4, at: 1 }));
    expect(one.ok).toBe(false);
  });

  it("passes the find options through", () => {
    const insensitive = dispatch(base(), replaceAllInNote({ noteId: "a1", query: "alpha", replacement: "Beta", at: 1 }));
    expect(insensitive.state.notes[0].content).toBe("# Beta\n\nhello world");
    const sensitive = registry.dispatch(base(), replaceAllInNote({ noteId: "a1", query: "alpha", replacement: "Beta", caseSensitive: true, at: 1 }));
    expect(sensitive.ok).toBe(false);
  });

  it("never merges with the typing after it", () => {
    const first = dispatch(base(), replaceAllInNote({ noteId: "a1", query: "hello", replacement: "hi", at: 1000 }));
    const history = record(createHistory(), first.entry);
    const second = registry.dispatch(first.state, replaceAllInNote({ noteId: "a1", query: "world", replacement: "there", at: 1100 }));
    if (!second.ok) throw new Error(second.reason);
    const after = record(history, second.entry);
    expect(after.past).toHaveLength(2);
    expect(after.past.map((e) => e.label)).toEqual(["Replace all", "Replace all"]);
  });

  it("starts a new entry, and typing after it still merges with itself", () => {
    const replaced = dispatch(base(), replaceAllInNote({ noteId: "a1", query: "hello", replacement: "hi", at: 1000 }));
    let history = record(createHistory(), replaced.entry);
    const typed = registry.dispatch(replaced.state, textEdit({ noteId: "a1", content: "h", at: 1100 }));
    if (!typed.ok) throw new Error(typed.reason);
    history = record(history, typed.entry);
    const typedAgain = registry.dispatch(typed.state, textEdit({ noteId: "a1", content: "he", at: 1200 }));
    if (!typedAgain.ok) throw new Error(typedAgain.reason);
    history = record(history, typedAgain.entry);
    expect(history.past).toHaveLength(2);
    expect(history.past[1].label).toBe("Edit note");
  });

  it("undoes a replace all the way back, timestamp included", () => {
    const before = base();
    const { undone } = roundTrip(before, replaceAllInNote({ noteId: "a1", query: "l", replacement: "L", at: 100 }));
    expect(JSON.stringify(undone)).toBe(JSON.stringify(before));
  });
});

describe("note.delete", () => {
  it("moves the note to the trash and keeps its row, body and folder", () => {
    const out = dispatch(base(), deleteNote({ noteId: "a1", at: 500 }));
    const gone = out.state.notes.find((n) => n.id === "a1")!;
    expect(gone.deletedAt).toBe(500);
    expect(gone.content).toBe(alpha.content);
    expect(gone.folder).toBe(alpha.folder);
    expect(gone.title).toBe(alpha.title);
  });

  it("undo brings it back live under the same title", () => {
    const before = base();
    const applied = dispatch(before, deleteNote({ noteId: "a1", at: 500 }));
    const history = record(createHistory(), applied.entry);
    const undone = undoLast(registry, history, applied.state);
    if (!undone.ok) throw new Error(undone.reason);
    const back = undone.state.notes.find((n) => n.id === "a1")!;
    expect(back.deletedAt).toBeUndefined();
    expect(back.title).toBe("Alpha");
    expect(back.content).toBe(alpha.content);
    expect(undone.state.notes).toHaveLength(before.notes.length);
  });

  it("records a history label that names the note, while the menu keeps the plain one", () => {
    // "Undo Delete note" says nothing about which note came back. The history entry carries the title;
    // the command's own label stays static because that is what the palette lists.
    const out = dispatch(base(), deleteNote({ noteId: "a1", at: 500 }));
    expect(out.entry.label).toBe('Delete "Alpha"');
    expect(registry.list().find((c) => c.id === "note.delete")!.label).toBe("Delete note");
  });

  it("refuses a note that is already in the trash", () => {
    const state: NotesState = { notes: [mk({ deletedAt: 5 })], folders: [] };
    const out = registry.dispatch(state, deleteNote({ noteId: "a1", at: 100 }));
    expect(out.ok).toBe(false);
    if (!out.ok) expect(out.reason).toMatch(/already in the Trash/);
  });

  it("refuses a note that is not here", () => {
    const out = registry.dispatch(base(), deleteNote({ noteId: "nope", at: 100 }));
    expect(out.ok).toBe(false);
  });
});

describe("note.restore", () => {
  it("clears deletedAt and puts the note back where it was", () => {
    const state: NotesState = { notes: [mk({ deletedAt: 5 }), beta], folders: ["Projects"] };
    const out = dispatch(state, restoreFromTrash({ noteId: "a1", at: 600 }));
    const back = out.state.notes.find((n) => n.id === "a1")!;
    expect(back.deletedAt).toBeUndefined();
    expect(back.title).toBe("Alpha");
  });

  it("comes back under a new title when a live note took the old one", () => {
    // Delete "Alpha", then someone names a new note "Alpha": restoring the old bytes would leave two
    // live notes with one title and every [[Alpha]] pointing at whichever the tree listed first.
    const state: NotesState = { notes: [mk({ deletedAt: 5 }), mk({ id: "c3", title: "Alpha", content: "# Alpha\n\nnew one" })], folders: [] };
    const out = dispatch(state, restoreFromTrash({ noteId: "a1", at: 600 }));
    const back = out.state.notes.find((n) => n.id === "a1")!;
    expect(back.title).toBe("Alpha 2");
    expect(out.state.notes.filter((n) => n.deletedAt === undefined).map((n) => n.title)).toEqual(["Alpha 2", "Alpha"]);
  });

  it("undoing a restore puts the note back in the trash exactly as it was", () => {
    const state: NotesState = { notes: [mk({ deletedAt: 5 }), mk({ id: "c3", title: "Alpha", content: "# Alpha\n\nnew one" })], folders: [] };
    const applied = dispatch(state, restoreFromTrash({ noteId: "a1", at: 600 }));
    const history = record(createHistory(), applied.entry);
    const undone = undoLast(registry, history, applied.state);
    if (!undone.ok) throw new Error(undone.reason);
    expect(JSON.stringify(undone.state)).toBe(JSON.stringify(state));
  });

  it("refuses a note that is not in the trash", () => {
    const out = registry.dispatch(base(), restoreFromTrash({ noteId: "a1", at: 100 }));
    expect(out.ok).toBe(false);
    if (!out.ok) expect(out.reason).toMatch(/not in the Trash/);
  });
});

describe("which notes a title has to avoid", () => {
  /** A trashed note still sitting in `notes`, which is what the app's state looks like after a delete. */
  const withTrashedAlpha = (): NotesState => ({ notes: [mk({ deletedAt: 5 }), beta, template], folders: ["Projects", "Templates"] });

  it("gives a new note the title a trashed note is holding", () => {
    const out = liveRegistry.dispatch(withTrashedAlpha(), createNote({ id: "c3", title: "Alpha", at: 100 }));
    expect(out.ok).toBe(true);
    if (out.ok) expect(out.state.notes.find((n) => n.id === "c3")!.title).toBe("Alpha");
  });

  it("renames a live note to the title of a trashed one", () => {
    const out = liveRegistry.dispatch(withTrashedAlpha(), renameNote({ noteId: "b2", title: "Alpha", at: 100 }));
    expect(out.ok).toBe(true);
    if (out.ok) expect(out.state.notes.find((n) => n.id === "b2")!.title).toBe("Alpha");
  });

  it("still counts a trashed title as taken when no predicate is supplied", () => {
    // The default has to stay the old behaviour: a caller that never mentions the trash sees exactly
    // what it saw before this change.
    const created = registry.dispatch(withTrashedAlpha(), createNote({ id: "c3", title: "Alpha", at: 100 }));
    expect(created.ok).toBe(true);
    if (created.ok) expect(created.state.notes.find((n) => n.id === "c3")!.title).toBe("Alpha 2");
    const renamed = registry.dispatch(withTrashedAlpha(), renameNote({ noteId: "b2", title: "Alpha", at: 100 }));
    expect(renamed.ok).toBe(true);
    if (renamed.ok) expect(renamed.state.notes.find((n) => n.id === "b2")!.title).toBe("Alpha 2");
  });

  it("still refuses the title of a live note", () => {
    const out = liveRegistry.dispatch(base(), createNote({ id: "c3", title: "Alpha", at: 100 }));
    expect(out.ok).toBe(true);
    if (out.ok) expect(out.state.notes.find((n) => n.id === "c3")!.title).toBe("Alpha 2");
  });
});

describe("every registered command", () => {
  const cases: { name: string; call: CommandCall; exact?: boolean }[] = [
    { name: "note.create", call: createNote({ id: "c3", title: "Gamma", at: 100 }) },
    { name: "text.edit", call: textEdit({ noteId: "a1", content: "rewritten", at: 100 }) },
    { name: "note.rename", call: renameNote({ noteId: "a1", title: "Alpha Prime", at: 100 }) },
    { name: "note.move", call: moveNote({ noteId: "a1", folder: "Templates", at: 100 }) },
    { name: "folder.create", call: createFolder({ name: "Work", at: 100 }) },
    { name: "note.duplicate", call: duplicateNote({ noteId: "a1", id: "c3", at: 100 }) },
    { name: "note.fromTemplate", call: fromTemplate({ id: "c3", templateId: "t9", title: "Plan", at: 100 }) },
    { name: "capture.append", call: appendCapture({ noteId: "a1", text: "note to self", at: 100 }) },
    { name: "text.insert", call: insertText({ noteId: "a1", index: 3, text: "inserted ", at: 100 }) },
    { name: "text.wrap", call: wrapSelection({ noteId: "a1", start: 2, end: 7, left: "_", right: "_", at: 100 }) },
    { name: "line.prefix", call: prefixLine({ noteId: "a1", caret: 8, prefix: "> ", at: 100 }) },
    { name: "text.replaceAll", call: replaceAllInNote({ noteId: "a1", query: "world", replacement: "there", at: 100 }) },
    { name: "text.replace", call: replaceInNote({ noteId: "a1", query: "world", replacement: "there", offset: 15, at: 100 }) },
    { name: "text.replaceAcross", call: replaceAcrossNotes({ changes: [{ noteId: "a1", content: "rewritten" }, { noteId: "b2", content: "also rewritten" }], at: 100 }) },
    // The two trash commands are here so the registry list stays a complete inventory. They are not in
    // the byte-for-byte round trip below because a delete bumps `updated` to the moment of the delete
    // (lib/trash.ts:7 does that, and the app's own undo has always behaved this way); what they do
    // guarantee is asserted in their own describe.
    { name: "note.delete", call: deleteNote({ noteId: "a1", at: 100 }), exact: false },
    { name: "note.restore", call: restoreFromTrash({ noteId: "a1", at: 100 }), exact: false },
    { name: "note.append", call: appendToNote({ noteId: "a1", text: "\n![](attach:file0001)\n", at: 100 }) },
    { name: "note.favourite", call: toggleFavourite({ noteId: "a1", at: 100 }) },
    // Its notes wait in lib/vault-stage.ts, so a round trip needs a staged vault rather than a call with a
    // token in it. That round trip lives with the import: lib/vault-import.test.ts.
    { name: "vault.import", call: vaultImport({ token: "staged", at: 100 }), exact: false },
  ];

  for (const { name, call, exact = true } of cases) {
    if (!exact) continue;
    it(`${name}: apply then undo returns the workspace byte for byte`, () => {
      const before = base();
      const { undone } = roundTrip(before, call);
      expect(JSON.stringify(undone)).toBe(JSON.stringify(before));
    });

    it(`${name}: apply then undo then redo returns the applied workspace`, () => {
      const before = base();
      const applied = dispatch(before, call);
      const history = record(createHistory(), applied.entry);
      const undone = undoLast(registry, history, applied.state);
      if (!undone.ok) throw new Error(undone.reason);
      const redone = redoLast(registry, undone.history, undone.state);
      if (!redone.ok) throw new Error(redone.reason);
      expect(JSON.stringify(redone.state)).toBe(JSON.stringify(applied.state));
    });
  }

  it("registers exactly the eighteen commands that exist today", () => {
    expect(registry.list().map((c) => c.id).sort()).toEqual(cases.map((c) => c.name).sort());
  });

  it("declares an argument spec for every command", () => {
    for (const def of registry.list()) expect(Object.keys(def.args).length).toBeGreaterThan(0);
  });
});

describe("an empty folder is a value, not a missing argument", () => {
  it("creates a note at the root when the folder is the empty string", () => {
    // The app always passes the folder it is in, and the root is "". Declaring the argument `string` made
    // the guard refuse it, so every New note button outside a folder created nothing.
    const out = dispatch(base(), createNote({ id: "n1", title: "Root note", folder: "", at: 10 }));
    const made = out.state.notes.find((n) => n.id === "n1");
    expect(made).toBeDefined();
    expect(made?.folder).toBe("");
  });

  it("makes a note from a template at the root when the folder is the empty string", () => {
    const out = dispatch(base(), fromTemplate({ id: "n2", templateId: "t9", title: "From template", folder: "", at: 10 }));
    expect(out.state.notes.find((n) => n.id === "n2")?.folder).toBe("");
  });
});

describe("replacing in several notes at once", () => {
  const changes = [
    { noteId: "a1", content: "# Alpha\n\nhello there" },
    { noteId: "b2", content: "see [[Alpha]] and [[Alpha|first]] hello" },
  ];

  it("is one history entry, and its label says how many notes it touched", () => {
    const out = dispatch(base(), replaceAcrossNotes({ changes, at: 10 }));
    expect(out.entry.label).toBe("Replace in 2 notes");
    expect(out.entry.mergeKey).toBeNull();
  });

  it("puts every changed body back in one undo", () => {
    const out = dispatch(base(), replaceAcrossNotes({ changes, at: 10 }));
    expect(out.state.notes.find((n) => n.id === "a1")?.content).toBe("# Alpha\n\nhello there");
    const undone = undoLast(registry, record(createHistory(), out.entry), out.state);
    if (!undone.ok) throw new Error(undone.reason);
    expect(undone.state.notes.find((n) => n.id === "a1")?.content).toBe(alpha.content);
    expect(undone.state.notes.find((n) => n.id === "b2")?.content).toBe(beta.content);
  });

  it("does not merge with the keystroke after it", () => {
    const out = dispatch(base(), replaceAcrossNotes({ changes, at: 10 }));
    const history = record(createHistory(), out.entry);
    const after = dispatch(out.state, textEdit({ noteId: "a1", content: "# Alpha\n\nhello there!", at: 10 + 100 }));
    const merged = record(history, after.entry);
    expect(merged.past).toHaveLength(2);
  });

  it("refuses a list that names a note which is not here", () => {
    const out = registry.dispatch(base(), replaceAcrossNotes({ changes: [{ noteId: "gone", content: "x" }], at: 10 }));
    expect(out.ok).toBe(false);
    if (!out.ok) expect(out.reason).toMatch(/not here any more/);
  });

  it("refuses an edit without a note id rather than dropping it", () => {
    const bad = { id: "text.replaceAcross", args: { changes: [{ content: "x" }], at: 10 } };
    const out = registry.dispatch(base(), bad as CommandCall);
    expect(out.ok).toBe(false);
    if (!out.ok) expect(out.reason).toMatch(/note id/);
  });
});

describe("note.append", () => {
  it("appends a block verbatim, with no list marker and no trimming of the block", () => {
    const out = dispatch(base(), appendToNote({ noteId: "a1", text: "\n![](attach:file0001)\n", at: 100 }));
    expect(out.state.notes[0].content).toBe(`${alpha.content}\n![](attach:file0001)\n`);
  });

  it("trims the note's trailing whitespace first, so a second attachment does not open a gap", () => {
    const spaced: NotesState = { notes: [mk({ id: "a1", content: "line\n\n\n" })], folders: [] };
    const out = dispatch(spaced, appendToNote({ noteId: "a1", text: "\n[x](attach:file0002)\n", at: 100 }));
    expect(out.state.notes[0].content).toBe("line\n[x](attach:file0002)\n");
  });

  it("refuses a note that is not here, and refuses empty text", () => {
    expect(registry.dispatch(base(), appendToNote({ noteId: "gone", text: "x", at: 100 })).ok).toBe(false);
    expect(registry.dispatch(base(), appendToNote({ noteId: "a1", text: "   ", at: 100 })).ok).toBe(false);
  });

  it("undoes to the previous body, so an attachment reference is one undo away from gone", () => {
    const { undone } = roundTrip(base(), appendToNote({ noteId: "a1", text: "\n![](attach:file0001)\n", at: 100 }));
    expect(undone.notes[0].content).toBe(alpha.content);
  });
});

describe("note.favourite", () => {
  const favourited = (): NotesState => ({ notes: [mk({ favouritedAt: 200 }), beta], folders: ["Projects", "Templates"] });

  it("stamps the moment it was favourited and leaves the note's own updated time alone", () => {
    // A star is not an edit: stamping `updated` would move the note to the top of an updated-ordered list
    // and write a revision for a change to none of its text.
    const out = dispatch(base(), toggleFavourite({ noteId: "a1", at: 700 }));
    expect(out.state.notes[0].favouritedAt).toBe(700);
    expect(out.state.notes[0].updated).toBe(alpha.updated);
    expect(out.state.notes[0].content).toBe(alpha.content);
    expect(out.state.notes[1]).toEqual(beta);
  });

  it("takes the mark off by removing the field, so a note that stopped being one is stored like a note that never was", () => {
    const out = dispatch(favourited(), toggleFavourite({ noteId: "a1", at: 700 }));
    expect("favouritedAt" in out.state.notes[0]).toBe(false);
    expect(out.state.notes[0].updated).toBe(alpha.updated);
  });

  it("keeps the moment a note already had, so a second tap cannot reorder the list", () => {
    const out = dispatch(favourited(), favouriteNote({ noteId: "a1", on: true, at: 900 }));
    expect(out.state.notes[0].favouritedAt).toBe(200);
  });

  it("changes nothing when asked to remove a favourite the note never had", () => {
    const out = dispatch(base(), favouriteNote({ noteId: "a1", on: false, at: 900 }));
    expect(out.state.notes).toEqual(base().notes);
  });

  it("undoes to the moment the note was favourited, not the moment of the undo", () => {
    // A toggle as the inverse would mint the undo's own clock as the new moment, and the note would come
    // back at the top of the list instead of where it was.
    const { undone } = roundTrip(favourited(), favouriteNote({ noteId: "a1", on: false, at: 999 }));
    expect(undone.notes[0].favouritedAt).toBe(200);
  });

  it("undoes an added favourite by removing it again", () => {
    const { undone } = roundTrip(base(), toggleFavourite({ noteId: "a1", at: 700 }));
    expect("favouritedAt" in undone.notes[0]).toBe(false);
  });

  it("says which way it went, so the history is not just the word Favourite", () => {
    const added = dispatch(base(), toggleFavourite({ noteId: "a1", at: 700 }));
    const removed = dispatch(favourited(), toggleFavourite({ noteId: "a1", at: 700 }));
    expect(added.entry.label).toBe("Add to favourites");
    expect(removed.entry.label).toBe("Remove from favourites");
  });

  it("refuses a note that is not here", () => {
    expect(registry.dispatch(base(), toggleFavourite({ noteId: "gone", at: 700 })).ok).toBe(false);
  });

  it("keeps the star through a rename, because a rename rewrites the title and the links and not the record", () => {
    const out = dispatch(favourited(), renameNote({ noteId: "a1", title: "Alpha renamed", at: 800 }));
    expect(out.state.notes[0].title).toBe("Alpha renamed");
    expect(out.state.notes[0].favouritedAt).toBe(200);
  });

  it("keeps the star through the trash and back", () => {
    const deleted = dispatch(favourited(), deleteNote({ noteId: "a1", at: 800 }));
    expect(deleted.state.notes[0].favouritedAt).toBe(200);
    const restored = dispatch(deleted.state, restoreFromTrash({ noteId: "a1", at: 900 }));
    expect(restored.state.notes[0].favouritedAt).toBe(200);
  });
});
