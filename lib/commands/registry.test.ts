import { describe, expect, it } from "vitest";
import type { Note } from "@/lib/notes";
import { createHistory, peekUndo, record } from "./history";
import { applyInverse, createRegistry, redoLast, undoLast, validateArgs } from "./registry";
import type { CommandCall, CommandDef, NotesState } from "./types";

const mk = (over: Partial<Note> = {}): Note => ({ id: "a1", title: "Alpha", folder: "", content: "hello", created: 1, updated: 1, ...over });

const state = (notes: Note[] = [mk()], folders: string[] = []): NotesState => ({ notes, folders });

/** A command with an exact inverse: set a note's title. */
const rename: CommandDef<NotesState> = {
  id: "test.rename",
  label: "Rename",
  args: { noteId: "string", title: "string", at: "number" },
  precheck: (s, a) => (s.notes.some((n) => n.id === a.noteId) ? null : "no such note"),
  apply: (s, a) => ({ ...s, notes: s.notes.map((n) => (n.id === a.noteId ? { ...n, title: a.title as string, updated: a.at as number } : n)) }),
  inverse: (s, a) => {
    const before = s.notes.find((n) => n.id === a.noteId);
    if (!before) return null;
    return { kind: "command", call: { id: "test.rename", args: { noteId: a.noteId, title: before.title, at: before.updated } } };
  },
};

/** A command with no exact inverse, so the registry snapshots what it touched. */
const touchAll: CommandDef<NotesState> = {
  id: "test.touch",
  label: "Touch every note",
  args: { at: "number" },
  apply: (s, a) => ({ ...s, notes: s.notes.map((n) => ({ ...n, updated: a.at as number })) }),
  affected: (before, _a, next) => next.notes.filter((n, i) => JSON.stringify(n) !== JSON.stringify(before.notes[i])).map((n) => n.id),
};

/** A command whose apply throws, to prove nothing is half-applied. */
const explode: CommandDef<NotesState> = {
  id: "test.explode",
  label: "Explode",
  args: {},
  apply: () => {
    throw new Error("boom");
  },
  affected: () => [],
};

const registry = createRegistry<NotesState>([rename, touchAll, explode]);

const call = (id: string, args: Record<string, unknown> = {}): CommandCall => ({ id, args });

describe("createRegistry", () => {
  it("refuses two commands with the same id", () => {
    expect(() => createRegistry([rename, rename])).toThrow(/registered as/);
  });

  it("refuses a command that could never be undone", () => {
    const noUndo = { ...rename, inverse: undefined, affected: undefined } as CommandDef<NotesState>;
    expect(() => createRegistry([noUndo])).toThrow(/neither an inverse nor affected notes/);
  });
});

describe("validateArgs", () => {
  it("rejects an unknown argument rather than ignoring it", () => {
    expect(validateArgs("c", { noteId: "string" }, { noteID: "x" })).toMatch(/unknown argument/);
  });

  it("rejects a missing required argument", () => {
    expect(validateArgs("c", { noteId: "string" }, {})).toMatch(/required/);
  });

  it("rejects an empty string but allows empty text", () => {
    expect(validateArgs("c", { noteId: "string" }, { noteId: "" })).toMatch(/must not be empty/);
    expect(validateArgs("c", { body: "text" }, { body: "" })).toBeNull();
  });

  it("rejects a fraction where a whole number is declared", () => {
    expect(validateArgs("c", { at: "int" }, { at: 1.5 })).toMatch(/whole number/);
  });
});

describe("dispatch", () => {
  it("returns a new state and exactly one entry", () => {
    const before = state();
    const out = registry.dispatch(before, call("test.rename", { noteId: "a1", title: "Beta", at: 5 }));
    expect(out.ok).toBe(true);
    if (!out.ok) return;
    expect(out.state.notes[0].title).toBe("Beta");
    expect(out.entry.commandId).toBe("test.rename");
    expect(out.entry.forward.id).toBe("test.rename");
  });

  it("refuses an unknown command without touching the state", () => {
    const before = state();
    const out = registry.dispatch(before, call("nope"));
    expect(out).toEqual({ ok: false, reason: 'There is no command called "nope".' });
  });

  it("returns the same state object when precheck refuses", () => {
    const before = state();
    const out = registry.dispatch(before, call("test.rename", { noteId: "zz", title: "x", at: 1 }));
    expect(out.ok).toBe(false);
    expect(before.notes[0].title).toBe("Alpha");
  });

  it("leaves the state untouched when apply throws", () => {
    const before = state();
    const out = registry.dispatch(before, call("test.explode"));
    expect(out.ok).toBe(false);
    if (out.ok) return;
    expect(out.reason).toMatch(/failed: boom/);
    expect(JSON.stringify(before)).toBe(JSON.stringify(state()));
  });

  it("never mutates the state it was given", () => {
    const notes = [Object.freeze(mk())];
    const before = Object.freeze({ notes: Object.freeze(notes) as Note[], folders: Object.freeze([] as string[]) as string[] });
    const out = registry.dispatch(before as NotesState, call("test.rename", { noteId: "a1", title: "Beta", at: 5 }));
    expect(out.ok).toBe(true);
    expect(before.notes[0].title).toBe("Alpha");
  });

  it("builds a snapshot when a command has no exact inverse", () => {
    const out = registry.dispatch(state(), call("test.touch", { at: 9 }));
    expect(out.ok).toBe(true);
    if (!out.ok) return;
    expect(out.entry.inverse.kind).toBe("snapshot");
  });

  it("refuses a command whose inverse cannot be built", () => {
    const flaky: CommandDef<NotesState> = {
      ...rename,
      inverse: () => {
        throw new Error("no inverse today");
      },
    };
    const reg = createRegistry<NotesState>([flaky]);
    const out = reg.dispatch(state(), call("test.rename", { noteId: "a1", title: "Beta", at: 5 }));
    expect(out.ok).toBe(false);
    if (out.ok) return;
    expect(out.reason).toMatch(/could not be undone/);
  });
});

describe("the after-commit hook", () => {
  it("is called once, after the command, with the new state and the notes it touched", () => {
    const seen: string[] = [];
    const ids: string[][] = [];
    const out = registry.dispatch(state(), call("test.rename", { noteId: "a1", title: "Beta", at: 5 }), {
      afterCommit: (_c, next, affectedIds) => { seen.push(next.notes[0].title); ids.push(affectedIds); },
    });
    expect(out.ok).toBe(true);
    expect(seen).toEqual(["Beta"]);
    expect(ids).toEqual([["a1"]]);
  });

  it("is not called when the command is refused", () => {
    let calls = 0;
    registry.dispatch(state(), call("test.rename", { noteId: "zz", title: "x", at: 1 }), {
      afterCommit: () => {
        calls += 1;
      },
    });
    expect(calls).toBe(0);
  });

  it("reports a hook failure without undoing the committed command", () => {
    const out = registry.dispatch(state(), call("test.rename", { noteId: "a1", title: "Beta", at: 5 }), {
      afterCommit: () => {
        throw new Error("queue is down");
      },
    });
    expect(out.ok).toBe(true);
    if (!out.ok) return;
    expect(out.hookError).toBe("queue is down");
    expect(out.state.notes[0].title).toBe("Beta");
  });
});

describe("affectedIds", () => {
  it("names the note a command with an exact inverse changed", () => {
    // A command that declares an inverse says nothing about which notes it touched, so the registry
    // diffs the two states. This is what lets a per-note writer be handed an identity rather than a
    // whole new workspace.
    const out = registry.dispatch(state([mk(), mk({ id: "b2" })]), call("test.rename", { noteId: "a1", title: "Beta", at: 5 }));
    expect(out.ok).toBe(true);
    if (!out.ok) return;
    expect(out.affectedIds).toEqual(["a1"]);
  });

  it("names every note a snapshot command changed", () => {
    const out = registry.dispatch(state([mk(), mk({ id: "b2" })]), call("test.touch", { at: 9 }));
    expect(out.ok).toBe(true);
    if (!out.ok) return;
    expect(out.affectedIds.sort()).toEqual(["a1", "b2"]);
  });

  it("names the new note a creation added", () => {
    const create: CommandDef<NotesState> = {
      id: "test.create",
      label: "Create",
      args: { id: "string", at: "number" },
      apply: (s, a) => ({ ...s, notes: [{ ...mk(), id: a.id as string }, ...s.notes] }),
      affected: (_s, a) => [a.id as string],
    };
    const r = createRegistry<NotesState>([create]);
    const out = r.dispatch(state(), call("test.create", { id: "c3", at: 1 }));
    expect(out.ok).toBe(true);
    if (!out.ok) return;
    expect(out.affectedIds).toEqual(["c3"]);
  });
});

describe("undo and redo", () => {
  it("round-trips a command with an exact inverse", () => {
    const before = state();
    const applied = registry.dispatch(before, call("test.rename", { noteId: "a1", title: "Beta", at: 5 }));
    expect(applied.ok).toBe(true);
    if (!applied.ok) return;
    const history = record(createHistory(), applied.entry);

    const undone = undoLast(registry, history, applied.state);
    expect(undone.ok).toBe(true);
    if (!undone.ok) return;
    expect(JSON.stringify(undone.state)).toBe(JSON.stringify(before));

    const redone = redoLast(registry, undone.history, undone.state);
    expect(redone.ok).toBe(true);
    if (!redone.ok) return;
    expect(redone.state.notes[0].title).toBe("Beta");
  });

  it("round-trips a snapshot command", () => {
    const before = state();
    const applied = registry.dispatch(before, call("test.touch", { at: 9 }));
    if (!applied.ok) throw new Error("should have applied");
    const undone = applyInverse(registry, applied.state, applied.entry.inverse);
    expect(undone.ok).toBe(true);
    if (!undone.ok) return;
    expect(JSON.stringify(undone.state)).toBe(JSON.stringify(before));
  });

  it("refuses to restore a note that changed after the step, instead of overwriting it", () => {
    const before = state();
    const applied = registry.dispatch(before, call("test.touch", { at: 9 }));
    if (!applied.ok) throw new Error("should have applied");
    // Someone edits the note after the step being reversed.
    const later = { ...applied.state, notes: applied.state.notes.map((n) => ({ ...n, content: "written later" })) };
    const undone = applyInverse(registry, later, applied.entry.inverse);
    expect(undone.ok).toBe(false);
    if (undone.ok) return;
    expect(undone.reason).toMatch(/changed after that step/);
    expect(later.notes[0].content).toBe("written later");
  });

  it("leaves the history alone when an undo is refused", () => {
    const applied = registry.dispatch(state(), call("test.touch", { at: 9 }));
    if (!applied.ok) throw new Error("should have applied");
    const history = record(createHistory(), applied.entry);
    const later = { ...applied.state, notes: applied.state.notes.map((n) => ({ ...n, content: "x" })) };
    const out = undoLast(registry, history, later);
    expect(out.ok).toBe(false);
    expect(peekUndo(history)).not.toBeNull();
  });

  it("says there is nothing to undo on an empty history", () => {
    const out = undoLast(registry, createHistory(), state());
    expect(out).toEqual({ ok: false, reason: "There is nothing to undo." });
  });
});
