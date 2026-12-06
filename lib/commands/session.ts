import type { CommandCall, NotesState } from "./types";
import { canRedo, canUndo, createHistory, record, redoLabel, undoLabel, type History } from "./history";
import { createRegistry, redoLast, undoLast, type Registry } from "./registry";
import { noteCommands, type NoteCommandDeps } from "./note-commands";
import { noopQueue, queueHook, type OperationKind, type OperationQueue } from "./queue";
import { changedIds } from "./diff";

/** The object a screen holds: a registry, a history and the wiring between them and the app's state.
 *
 *  This is P1B-1's core. It owns no React, no storage and no clock of its own: the app hands it a way to
 *  read the current workspace, a way to write a new one, and (optionally) a queue. That is what makes
 *  every behaviour below testable in today's harness, and it is why the same object can be wired into
 *  `components/App.tsx` on main or on PR #23 without a change here.
 *
 *  Nothing in this file reads the workspace except `getState()`, so a command always applies to the
 *  workspace as it is at the moment it runs, never to a copy captured when a button was rendered.
 */

export type SessionOptions<S extends NotesState> = {
  /** The workspace as it is right now. Read at the moment a command runs. */
  getState: () => S;
  /** Applies a new workspace. In the app this is the pair of state setters. */
  commit: (next: S) => void;
  /** The one link module's rename rule. `null` or omitted means `note.rename` is not registered at all,
   *  which is the honest state of main today: `lib/links.ts` (PR #26) is the only parser that should
   *  rewrite a link, and it is not on main yet. Until it is, the app keeps its existing rename path and
   *  everything else is dispatched here. */
  renameLinks?: NoteCommandDeps["renameLinks"] | null;
  /** Which notes a title may collide with, passed straight through to the commands. Omitted means every
   *  note counts, which is what a caller that has no trash wants. */
  isLive?: NoteCommandDeps["isLive"];
  /** Where committed operations go. Defaults to the no-op queue, so wiring the session does not depend
   *  on ADR-0013 landing. */
  queue?: OperationQueue;
  /** The revision the persistence adapter issued for a write. Only meaningful with a real queue; the
   *  default exists so the no-op queue does not have to know about it. The adapter is told which kind of
   *  write it is stamping: an undo carries the forward call, but it is a new write and needs a revision
   *  of its own, not the one that call was committed with. */
  revisionOf?: (call: CommandCall, kind: OperationKind) => number;
  /** The clock, for the `at` a command needs. Passed in so a test can fix it. */
  now?: () => number;
  /** Called after a commit, an undo or a redo, so a view can re-render and a menu can relabel. */
  onChange?: (reason: SessionChange) => void;
  /** Undo depth. Defaults to the history's own. */
  cap?: number;
};

export type SessionChange = "commit" | "undo" | "redo";

export type SessionResult = { ok: true; label: string } | { ok: false; reason: string };

export type Session<S extends NotesState> = {
  /** Every command that can be dispatched, for the palette and for review. */
  commands(): ReturnType<Registry<S>["list"]>;
  /** Runs one call. `at` is filled from the session's clock when the call does not carry one, so a
   *  button does not have to know what time it is. */
  run(call: CommandCall): SessionResult;
  undo(): SessionResult;
  redo(): SessionResult;
  canUndo(): boolean;
  canRedo(): boolean;
  /** What the menu shows next to Undo and Redo, or null when there is nothing to reverse. */
  undoLabel(): string | null;
  redoLabel(): string | null;
  /** The history, for a future "Undo history" panel. Read-only by convention: it is a snapshot copy. */
  history(): History;
  /** Forgets every entry without touching the notes. A switch between spaces needs it: the entries hold
   *  note ids and whole bodies from the notebook being left, and applying one against another notebook is
   *  at best a no-op and at worst a write into the wrong place (ADR-0024 section 4). */
  clearHistory(): void;
};

export function createSession<S extends NotesState>(options: SessionOptions<S>): Session<S> {
  const now = options.now ?? (() => Date.now());
  const queue = options.queue ?? noopQueue;
  const revisionOf = options.revisionOf ?? (() => 0);
  // A queue that enqueues nothing never reads the notes a call changed, and working those out is the
  // expensive part of a commit (a diff of the whole workspace, once per keystroke). So the hook is only
  // attached when there is somewhere for it to go.
  const queued = options.queue !== undefined && options.queue !== noopQueue;

  const defs = noteCommands<S>({ renameLinks: options.renameLinks ?? ((content) => content), isLive: options.isLive }).filter(
    // Without a link rule, `note.rename` is not offered. Registering it with an identity rule would look
    // like it worked while leaving every backlink pointing at the old title, which is worse than the
    // command being absent.
    (def) => def.id !== "note.rename" || Boolean(options.renameLinks),
  );
  const registry = createRegistry<S>(defs);

  let history = createHistory(options.cap);
  const afterCommit = queued ? queueHook(queue, revisionOf, now, "commit") : null;
  // Undo and redo are writes like any other: a tab that only hears about commits would miss an undo
  // entirely, which is the same lost note as a missed commit, one keystroke later.
  const afterUndo = queued ? queueHook(queue, revisionOf, now, "undo") : null;
  const afterRedo = queued ? queueHook(queue, revisionOf, now, "redo") : null;

  const announce = (reason: SessionChange) => options.onChange?.(reason);

  return {
    commands: () => registry.list(),

    run(call) {
      const state = options.getState();
      const withTime: CommandCall =
        call.args.at === undefined ? { id: call.id, args: { ...call.args, at: now() } } : call;
      const outcome = registry.dispatch(state, withTime, afterCommit ? { afterCommit } : undefined);
      if (!outcome.ok) return { ok: false, reason: outcome.reason };
      // The workspace is committed first and the history second: a state the user can see but cannot
      // undo is a smaller lie than an undo entry for a change that never reached the screen.
      options.commit(outcome.state);
      history = record(history, outcome.entry);
      announce("commit");
      return { ok: true, label: outcome.entry.label };
    },

    undo() {
      const before = options.getState();
      const outcome = undoLast(registry, history, before);
      if (!outcome.ok) return { ok: false, reason: outcome.reason };
      options.commit(outcome.state);
      history = outcome.history;
      if (afterUndo) afterUndo(outcome.entry.forward, outcome.state, changedIds(before, outcome.state));
      announce("undo");
      return { ok: true, label: outcome.entry.label };
    },

    redo() {
      const before = options.getState();
      const outcome = redoLast(registry, history, before);
      if (!outcome.ok) return { ok: false, reason: outcome.reason };
      options.commit(outcome.state);
      history = outcome.history;
      if (afterRedo) afterRedo(outcome.entry.forward, outcome.state, changedIds(before, outcome.state));
      announce("redo");
      return { ok: true, label: outcome.entry.label };
    },

    canUndo: () => canUndo(history),
    canRedo: () => canRedo(history),
    undoLabel: () => undoLabel(history),
    redoLabel: () => redoLabel(history),
    history: () => ({ past: history.past.slice(), future: history.future.slice(), cap: history.cap }),

    /** Drops every entry and leaves the notes exactly as they are. No change is announced: nothing about the
     *  notebook changed, so there is nothing for a view or a queue to react to. */
    clearHistory: () => {
      history = createHistory(options.cap);
    },
  };
}
