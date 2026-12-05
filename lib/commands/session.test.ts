import { describe, expect, it } from "vitest";
import type { Note } from "@/lib/notes";
import { renameLinks } from "@/lib/links";
import { MemoryQueue, type OperationKind } from "./queue";
import { createSession, type SessionChange } from "./session";
import { appendCapture, createFolder, createNote, deleteNote, moveNote, renameNote, textEdit, wrapSelection } from "./note-commands";
import type { CommandCall, NotesState } from "./types";

const mk = (over: Partial<Note> = {}): Note => ({ id: "a1", title: "Alpha", folder: "", content: "# Alpha\n\nhello world", created: 1, updated: 1, ...over });

/** A stand-in for the app: one workspace, two setters, and a record of every write. */
const harness = (start: NotesState = { notes: [mk()], folders: [] }, opts: { renameLinks?: ((c: string, f: string, t: string) => string) | null } = {}) => {
  let state = start;
  const writes: NotesState[] = [];
  const changes: SessionChange[] = [];
  const session = createSession<NotesState>({
    getState: () => state,
    commit: (next) => { state = next; writes.push(next); },
    renameLinks: opts.renameLinks ?? null,
    now: () => 5000,
    onChange: (reason) => changes.push(reason),
  });
  return { session, writes, changes, state: () => state };
};

describe("createSession", () => {
  it("fills the timestamp from the session clock when a call does not carry one", () => {
    const h = harness();
    // No `at`: the session supplies it, which is what lets a button dispatch without knowing the time.
    const out = h.session.run({ id: "note.create", args: { id: "c3", title: "Gamma" } });
    expect(out.ok).toBe(true);
    expect(h.state().notes[0]).toMatchObject({ id: "c3", created: 5000, updated: 5000 });
  });

  it("keeps a timestamp the call supplies", () => {
    const h = harness();
    h.session.run(createNote({ id: "c3", title: "Gamma", at: 111 }));
    expect(h.state().notes[0].created).toBe(111);
  });

  it("commits once per command and returns its label", () => {
    const h = harness();
    const out = h.session.run(textEdit({ noteId: "a1", content: "new", at: 1 }));
    expect(out).toEqual({ ok: true, label: "Edit note" });
    expect(h.writes).toHaveLength(1);
    expect(h.writes[0].notes[0].content).toBe("new");
  });

  it("does not commit when a command refuses, and says why", () => {
    const h = harness();
    const out = h.session.run(textEdit({ noteId: "gone", content: "x", at: 1 }));
    expect(out.ok).toBe(false);
    if (out.ok) return;
    expect(out.reason).toMatch(/not here any more/);
    expect(h.writes).toHaveLength(0);
    expect(h.session.canUndo()).toBe(false);
  });

  it("reads the workspace at the moment the command runs, not when the session was built", () => {
    let state: NotesState = { notes: [mk()], folders: [] };
    const session = createSession<NotesState>({ getState: () => state, commit: (next) => { state = next; }, now: () => 1 });
    state = { notes: [mk({ id: "a1", content: "changed outside the session" })], folders: [] };
    session.run(appendCapture({ noteId: "a1", text: "line" }));
    expect(state.notes[0].content).toBe("changed outside the session\n- line\n");
  });

  it("announces every commit, undo and redo", () => {
    const h = harness();
    h.session.run(textEdit({ noteId: "a1", content: "one", at: 1 }));
    h.session.undo();
    h.session.redo();
    expect(h.changes).toEqual(["commit", "undo", "redo"]);
  });
});

describe("undo and redo", () => {
  it("puts the workspace back and re-applies it", () => {
    const h = harness();
    const before = JSON.stringify(h.state());
    h.session.run(wrapSelection({ noteId: "a1", start: 0, end: 5, left: "**", right: "**", at: 1 }));
    const wrapped = JSON.stringify(h.state());
    expect(wrapped).not.toBe(before);

    const undone = h.session.undo();
    expect(undone).toEqual({ ok: true, label: "Format selection" });
    expect(JSON.stringify(h.state())).toBe(before);

    const redone = h.session.redo();
    expect(redone.ok).toBe(true);
    expect(JSON.stringify(h.state())).toBe(wrapped);
  });

  it("undoes a move to the trash, which is the step the toast's Undo button reverses", () => {
    // The toast's Undo calls session.undo() and nothing else, so this is that path: one delete, one undo,
    // and the note is live again with its body, folder and timestamp intact. The title carries a quote and
    // Arabic text because that is what the toast now wraps in <bdi>, and neither may reach the label.
    const title = 'خطة "Q1" للمشروع';
    const h = harness({ notes: [mk({ title })], folders: ["Work"] });

    const label = `Delete "${title}"`;
    const out = h.session.run(deleteNote({ noteId: "a1", at: 9000 }));
    expect(out).toEqual({ ok: true, label });
    expect(h.state().notes[0].deletedAt).toBeDefined();
    expect(h.session.undoLabel()).toBe(label);

    const undone = h.session.undo();
    expect(undone).toEqual({ ok: true, label });
    // Everything the user can see comes back: the title byte for byte, the body, the folder, and the row
    // is live again. `updated` does not: undo runs the trash's own restore, which is a real write at its own
    // timestamp (9000), so the round trip is not byte-identical and the test says so instead of hiding it.
    const back = h.state().notes[0];
    expect(back.deletedAt).toBeUndefined();
    expect(back.title).toBe(title);
    expect(back.content).toBe("# Alpha\n\nhello world");
    expect(back.folder).toBe("");
    expect(back.created).toBe(1);
    expect(back.updated).toBe(9000);
    expect(h.session.undoLabel()).toBeNull();
    expect(h.session.redoLabel()).toBe(label);
  });

  it("says there is nothing to undo on a fresh session", () => {
    const h = harness();
    const out = h.session.undo();
    expect(out.ok).toBe(false);
    if (out.ok) return;
    expect(out.reason).toMatch(/nothing to undo/);
    expect(h.writes).toHaveLength(0);
  });

  it("exposes labels for the menu and clears them as the stacks move", () => {
    const h = harness();
    expect(h.session.undoLabel()).toBeNull();
    h.session.run(moveNote({ noteId: "a1", folder: "Work", at: 1 }));
    expect(h.session.undoLabel()).toBe("Move note to folder");
    expect(h.session.redoLabel()).toBeNull();
    h.session.undo();
    expect(h.session.undoLabel()).toBeNull();
    expect(h.session.redoLabel()).toBe("Move note to folder");
  });

  it("keeps two sessions' histories apart", () => {
    const a = harness();
    const b = harness();
    a.session.run(createFolder({ name: "Work", at: 1 }));
    expect(a.session.canUndo()).toBe(true);
    expect(b.session.canUndo()).toBe(false);
  });

  it("undoes a creation by removing the note, and redoes it by putting it back", () => {
    const h = harness();
    h.session.run(createNote({ id: "c3", title: "Gamma", at: 1 }));
    expect(h.state().notes).toHaveLength(2);
    h.session.undo();
    expect(h.state().notes.map((n) => n.id)).toEqual(["a1"]);
    h.session.redo();
    expect(h.state().notes.map((n) => n.id)).toEqual(["c3", "a1"]);
  });
});

describe("the rename seam", () => {
  it("does not offer note.rename without a link rule", () => {
    const h = harness();
    expect(h.session.commands().some((c) => c.id === "note.rename")).toBe(false);
    expect(h.session.commands()).toHaveLength(14);
    const out = h.session.run(renameNote({ noteId: "a1", title: "Beta", at: 1 }));
    expect(out.ok).toBe(false);
  });

  it("offers note.rename once a link rule is supplied, and uses that rule", () => {
    const calls: string[] = [];
    const h = harness({ notes: [mk(), mk({ id: "b2", title: "Beta", content: "see [[Alpha]]" })], folders: [] }, {
      renameLinks: (content, from, to) => {
        calls.push(`${from}->${to}`);
        return content.replaceAll(`[[${from}]]`, `[[${to}]]`);
      },
    });
    expect(h.session.commands()).toHaveLength(15);
    const out = h.session.run(renameNote({ noteId: "a1", title: "Alpha Prime", at: 1 }));
    expect(out.ok).toBe(true);
    expect(calls).toEqual(["Alpha->Alpha Prime"]);
    expect(h.state().notes.find((n) => n.id === "b2")?.content).toBe("see [[Alpha Prime]]");
  });

  it("rewrites through lib/links.ts, so a rename agrees with what the renderer reads as a link", () => {
    // The rule the app injects is not a local one: it is the parser the renderer and the backlinks read
    // with, so a rename cannot disagree with what a reader sees. A fence looks prose-shaped but is not.
    const h = harness({
      notes: [mk(), mk({ id: "b2", title: "Beta", content: "see [[Alpha]]\n\n```\n[[Alpha]]\n```\n" })],
      folders: [],
    }, { renameLinks });
    const out = h.session.run(renameNote({ noteId: "a1", title: "Alpha Prime", at: 1 }));
    expect(out.ok).toBe(true);
    const content = h.state().notes.find((n) => n.id === "b2")!.content;
    expect(content).toContain("see [[Alpha Prime]]");
    expect(content).toContain("```\n[[Alpha]]\n```");
  });
});

describe("the queue seam", () => {
  it("enqueues a commit, an undo and a redo, each with its kind and the notes it changed", () => {
    // A writer that only heard about commits would miss the undo entirely, and a missed undo is the
    // same lost write as a missed commit - so undo and redo are operations like any other.
    const queue = new MemoryQueue();
    let state: NotesState = { notes: [mk()], folders: [] };
    const session = createSession<NotesState>({
      getState: () => state,
      commit: (next) => { state = next; },
      queue,
      revisionOf: (call: CommandCall) => call.id.length,
      now: () => 7,
    });
    session.run(textEdit({ noteId: "a1", content: "one", at: 1 }));
    session.undo();
    session.redo();
    expect(queue.operations.map((o) => o.kind)).toEqual(["commit", "undo", "redo"]);
    expect(queue.operations.every((o) => o.affectedIds.join() === "a1")).toBe(true);
    expect(queue.operations[1].call.id).toBe("text.edit");
    expect(queue.operations[0]).toMatchObject({ revision: "text.edit".length, at: 7 });
  });

  it("enqueues nothing when there is nothing to undo", () => {
    const queue = new MemoryQueue();
    let state: NotesState = { notes: [mk()], folders: [] };
    const session = createSession<NotesState>({ getState: () => state, commit: (next) => { state = next; }, queue });
    expect(session.undo().ok).toBe(false);
    expect(queue.length).toBe(0);
  });

  it("works with no queue at all", () => {
    const h = harness();
    expect(h.session.run(createFolder({ name: "Work", at: 1 })).ok).toBe(true);
  });

  it("asks for a fresh revision on undo and redo instead of reusing the forward call's", () => {
    // An adapter that hands back the revision it already recorded for a call is the ordinary shape: a
    // commit is stamped with the revision the store issued for it. Reusing that number for the undo
    // tells every consumer that the undo is a duplicate of the older write, so the undo is dropped and
    // the other tab keeps the note the person just took back. Undo and redo are writes of their own and
    // must be stamped with a revision of their own.
    const queue = new MemoryQueue();
    const recorded = new Map<string, number>();
    let next = 0;
    const revisionOf = (call: CommandCall, kind?: OperationKind) => {
      if (kind === "undo" || kind === "redo") return ++next;
      const known = recorded.get(call.id);
      if (known !== undefined) return known;
      const fresh = ++next;
      recorded.set(call.id, fresh);
      return fresh;
    };
    let state: NotesState = { notes: [mk()], folders: [] };
    const session = createSession<NotesState>({
      getState: () => state,
      commit: (nextState) => { state = nextState; },
      queue,
      revisionOf,
      now: () => 7,
    });
    expect(session.run(textEdit({ noteId: "a1", content: "one", at: 1 })).ok).toBe(true);
    expect(session.undo().ok).toBe(true);
    expect(session.redo().ok).toBe(true);
    expect(queue.operations.map((o) => o.kind)).toEqual(["commit", "undo", "redo"]);
    expect(queue.operations.map((o) => o.revision)).toEqual([1, 2, 3]);
  });
});

describe("work a commit does not have to do", () => {
  it("serializes no note when no queue is configured", () => {
    // The ids a call changed exist for the persistence adapter. With nothing attached, working them out
    // is pure cost: the diff serializes every note in the workspace twice, which measured 2.61 ms per
    // keystroke at 200 notes and 23.22 ms at 2000 (0.07 and 0.03 with the diff skipped). A count is the
    // guard rather than a stopwatch: it is the same signal without a threshold that CI load can trip.
    const notes = Array.from({ length: 2000 }, (_, i) => mk({ id: `n${i}`, title: `Note ${i}` }));
    const h = harness({ notes, folders: [] });
    const real = JSON.stringify;
    let serialized = 0;
    JSON.stringify = ((value: unknown, ...rest: unknown[]) => {
      if (value && typeof value === "object" && !Array.isArray(value) && "content" in value && "title" in value) {
        serialized += 1;
      }
      return (real as (v: unknown, ...r: unknown[]) => string)(value, ...rest);
    }) as typeof JSON.stringify;
    let ok = false;
    try {
      ok = h.session.run(textEdit({ noteId: "n0", content: "hello", at: 1 })).ok;
    } finally {
      JSON.stringify = real;
    }
    expect(ok).toBe(true);
    expect(h.state().notes.find((n) => n.id === "n0")?.content).toBe("hello");
    expect(serialized).toBe(0);
  });
});
