import { describe, expect, it } from "vitest";
import type { Note } from "@/lib/notes";
import { createHistory, record } from "./history";
import { noteCommands, textEdit } from "./note-commands";
import { MemoryQueue, noopQueue, queueHook, type OperationQueue, type QueuedOperation } from "./queue";
import { createRegistry } from "./registry";
import type { CommandCall, NotesState } from "./types";

const mk = (over: Partial<Note> = {}): Note => ({ id: "a1", title: "Alpha", folder: "", content: "# Alpha\n\nhello", created: 1, updated: 1, ...over });
const base = (): NotesState => ({ notes: [mk()], folders: [] });

const registry = createRegistry<NotesState>(noteCommands<NotesState>({
  renameLinks: (content) => content,
}));

/** A queue that records the revision the adapter hands it, standing in for the store. */
const fixedRevision = (call: CommandCall) => call.id.length;

describe("noopQueue", () => {
  it("accepts an operation and does nothing with it", () => {
    expect(() => noopQueue.enqueue({ call: textEdit({ noteId: "a1", content: "x", at: 1 }), revision: 1, at: 1, affectedIds: ["a1"], kind: "commit" })).not.toThrow();
  });
});

describe("MemoryQueue", () => {
  it("keeps operations in the order they were enqueued", () => {
    const queue = new MemoryQueue();
    queue.enqueue({ call: textEdit({ noteId: "a1", content: "x", at: 1 }), revision: 1, at: 1, affectedIds: ["a1"], kind: "commit" });
    queue.enqueue({ call: textEdit({ noteId: "a1", content: "y", at: 2 }), revision: 2, at: 2, affectedIds: ["a1"], kind: "commit" });
    expect(queue.length).toBe(2);
    expect(queue.operations.map((o) => o.revision)).toEqual([1, 2]);
  });

  it("can be cleared", () => {
    const queue = new MemoryQueue();
    queue.enqueue({ call: textEdit({ noteId: "a1", content: "x", at: 1 }), revision: 1, at: 1, affectedIds: ["a1"], kind: "commit" });
    queue.clear();
    expect(queue.length).toBe(0);
  });
});

describe("queueHook", () => {
  it("enqueues the call with the revision, the time and the notes it changed", () => {
    const queue = new MemoryQueue();
    const hook = queueHook(queue, fixedRevision, () => 4242);
    const call = textEdit({ noteId: "a1", content: "x", at: 1 });
    hook(call, undefined, ["a1"]);
    expect(queue.operations).toEqual([{ call, kind: "commit", revision: fixedRevision(call), at: 4242, affectedIds: ["a1"] }]);
  });

  it("stamps the kind it was built for, so undo and redo are not mistaken for commits", () => {
    const queue = new MemoryQueue();
    const hook = queueHook(queue, fixedRevision, () => 1, "undo");
    hook(textEdit({ noteId: "a1", content: "x", at: 1 }), undefined, ["a1"]);
    expect(queue.operations[0].kind).toBe("undo");
  });

  it("carries the notes the call touched, which is what a per-note writer needs", () => {
    // A whole-workspace replace tells a per-note writer nothing; without these ids a revision counter
    // cannot tell which note a write is about, so the payload carries them from the command layer.
    const queue = new MemoryQueue();
    const hook = queueHook(queue, fixedRevision, () => 1);
    hook(textEdit({ noteId: "a1", content: "x", at: 1 }), undefined, ["a1", "b2"]);
    expect(queue.operations[0].affectedIds).toEqual(["a1", "b2"]);
  });

  it("asks the adapter for the revision instead of inventing one", () => {
    const queue = new MemoryQueue();
    const asked: string[] = [];
    const hook = queueHook(queue, (call) => { asked.push(call.id); return 7; }, () => 1);
    hook(textEdit({ noteId: "a1", content: "x", at: 1 }), undefined, ["a1"]);
    expect(asked).toEqual(["text.edit"]);
    expect(queue.operations[0].revision).toBe(7);
  });
});

describe("the dispatcher's after-commit hook", () => {
  it("enqueues exactly one operation per committed command", () => {
    const queue = new MemoryQueue();
    const hooks = { afterCommit: queueHook(queue, fixedRevision, () => 1) };

    const first = registry.dispatch(base(), textEdit({ noteId: "a1", content: "one", at: 1 }), hooks);
    if (!first.ok) throw new Error(first.reason);
    const second = registry.dispatch(first.state, textEdit({ noteId: "a1", content: "two", at: 2000 }), hooks);
    if (!second.ok) throw new Error(second.reason);

    expect(queue.length).toBe(2);
    expect(queue.operations.map((o) => (o.call.args as { content: string }).content)).toEqual(["one", "two"]);
  });

  it("enqueues nothing for a command that was refused", () => {
    const queue = new MemoryQueue();
    const out = registry.dispatch(base(), textEdit({ noteId: "gone", content: "x", at: 1 }), { afterCommit: queueHook(queue, fixedRevision, () => 1) });
    expect(out.ok).toBe(false);
    expect(queue.length).toBe(0);
  });

  it("hands the hook the state the command produced, not the state it replaced", () => {
    const seen: { content: string; notes: number }[] = [];
    const out = registry.dispatch(base(), textEdit({ noteId: "a1", content: "after", at: 1 }), {
      afterCommit: (_call, next) => { seen.push({ content: next.notes[0].content, notes: next.notes.length }); },
    });
    expect(out.ok).toBe(true);
    expect(seen).toEqual([{ content: "after", notes: 1 }]);
  });

  it("keeps the command committed when the queue throws, and reports why", () => {
    const failing: OperationQueue = { enqueue() { throw new Error("storage is full"); } };
    const out = registry.dispatch(base(), textEdit({ noteId: "a1", content: "after", at: 1 }), { afterCommit: queueHook(failing, fixedRevision, () => 1) });
    expect(out.ok).toBe(true);
    if (!out.ok) return;
    expect(out.hookError).toBe("storage is full");
    expect(out.state.notes[0].content).toBe("after");
    // The step is still undoable, because the history entry was built before the hook ran.
    expect(out.entry.inverse).not.toBeNull();
  });

  it("records the step in history whether or not the queue is wired", () => {
    const queue = new MemoryQueue();
    const withQueue = registry.dispatch(base(), textEdit({ noteId: "a1", content: "x", at: 1 }), { afterCommit: queueHook(queue, fixedRevision, () => 1) });
    const without = registry.dispatch(base(), textEdit({ noteId: "a1", content: "x", at: 1 }));
    if (!withQueue.ok || !without.ok) throw new Error("both should apply");
    const a = record(createHistory(), withQueue.entry);
    const b = record(createHistory(), without.entry);
    expect(JSON.stringify(a)).toBe(JSON.stringify(b));
  });

  it("takes a queue built for tests without changing the dispatcher", () => {
    const queued: QueuedOperation[] = [];
    const queue: OperationQueue = { enqueue: (op) => { queued.push(op); } };
    registry.dispatch(base(), textEdit({ noteId: "a1", content: "x", at: 1 }), { afterCommit: queueHook(queue, fixedRevision, () => 99) });
    expect(queued).toHaveLength(1);
    expect(queued[0].at).toBe(99);
  });
});
