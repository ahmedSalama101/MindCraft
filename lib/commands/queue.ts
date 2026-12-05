import type { CommandCall } from "./types";

/** The seam between the dispatcher and the pending-operation queue (ADR-0014:26, ADR-0013).
 *
 *  ADR-0013 owns the queue's storage, format and retry policy, and none of that exists yet. So this
 *  module ships only the seam: an interface, a default that does nothing, and an in-memory
 *  implementation a test can assert against. The dispatcher calls the hook after a commit; turning the
 *  real queue on later replaces the implementation and changes nothing else.
 */

/** Which way the note moved. A writer that only hears about commits never hears an undo, and an undo
 *  that never reaches the other tab is the same lost write as a commit that never reaches it. */
export type OperationKind = "commit" | "undo" | "redo";

export type QueuedOperation = {
  /** The call this write is about: the command that was run, or - for an undo or a redo - the call
   *  being reversed or replayed. */
  call: CommandCall;
  kind: OperationKind;
  /** The notes this call changed. A whole-workspace replace says nothing about which note a write is
   *  about, and a per-note writer with a revision counter needs exactly that, so the command layer
   *  hands it over: it already knows, from `affected` or from a diff of the two states. */
  affectedIds: string[];
  /** The workspace or note revision the command produced. The persistence adapter computes it; the
   *  command layer never invents one, because a revision the store did not issue is worse than none. */
  revision: number;
  at: number;
};

export type OperationQueue = {
  enqueue(operation: QueuedOperation): void;
};

/** The default. Enqueues nothing and never fails, so the dispatcher's hook is safe to wire before the
 *  queue exists. */
export const noopQueue: OperationQueue = { enqueue() {} };

/** For tests, and for the app until ADR-0013 lands. */
export class MemoryQueue implements OperationQueue {
  readonly operations: QueuedOperation[] = [];
  enqueue(operation: QueuedOperation): void {
    this.operations.push(operation);
  }
  get length(): number {
    return this.operations.length;
  }
  clear(): void {
    this.operations.length = 0;
  }
}

/** Builds the hook the dispatcher takes. `revisionOf` is supplied by the persistence adapter, and
 *  `now` by the caller, so this stays pure enough to test with fixed values.
 *
 *  The adapter is told which kind of write it is stamping, because the three are not the same write. An
 *  undo carries the forward call - that is what makes it an undo - but it is a new write and needs a
 *  revision of its own. An adapter that answers with the revision it already recorded for that call
 *  hands back the older write's number, which every consumer reads as a duplicate. */
export function queueHook(
  queue: OperationQueue,
  revisionOf: (call: CommandCall, kind: OperationKind) => number,
  now: () => number,
  kind: OperationKind = "commit",
): (call: CommandCall, next: unknown, affectedIds: string[]) => void {
  return (call, _next, affectedIds) => {
    queue.enqueue({ call, kind, revision: revisionOf(call, kind), at: now(), affectedIds });
  };
}
