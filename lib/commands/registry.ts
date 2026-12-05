import type { Note } from "@/lib/notes";
import type {
  Args, ArgKind, ArgSpec, CommandCall, CommandDef, DispatchHooks, DispatchResult,
  HistoryEntry, Inverse, NotesState,
} from "./types";
import { confirmRedo, confirmUndo, peekRedo, peekUndo, type History } from "./history";
import { changedIds } from "./diff";

/** The dispatcher. ADR-0014: the only code allowed to change note or document state.
 *
 *  Nothing here writes, queues, renders or reads a clock. A command is applied in memory, and the
 *  result is a new state plus one history entry, or a refusal with a reason a person can read.
 */

export type ApplyResult<S> = { ok: true; state: S } | { ok: false; reason: string };

export type Registry<S extends NotesState> = {
  /** Every registered command, in registration order, for the palette and for review. */
  list(): CommandDef<S>[];
  get(id: string): CommandDef<S> | undefined;
  /** Applies one call and records nothing. This is what undo and redo use, so replaying a step does
   *  not append a second history entry. */
  apply(state: S, call: CommandCall): ApplyResult<S>;
  /** Applies one call and returns the entry that reverses it. */
  dispatch(state: S, call: CommandCall, hooks?: DispatchHooks<S>): DispatchResult<S>;
};

const sameNote = (a: Note | null, b: Note | null) => JSON.stringify(a) === JSON.stringify(b);
const sameList = (a: string[], b: string[]) => JSON.stringify(a) === JSON.stringify(b);

/** Checks the declared argument types before anything runs. An unknown key is refused rather than
 *  ignored: a call that says `noteid` where the command expects `noteId` must fail loudly, not apply a
 *  command with a missing argument. */
export function validateArgs(id: string, spec: ArgSpec, args: Args): string | null {
  for (const key of Object.keys(args)) {
    if (!(key in spec)) return `${id}: unknown argument "${key}".`;
  }
  for (const [key, kind] of Object.entries(spec)) {
    const value = args[key];
    const optional = kind.endsWith("?");
    const base = (optional ? kind.slice(0, -1) : kind) as ArgKind;
    if (value === undefined) {
      if (optional) continue;
      return `${id}: "${key}" is required.`;
    }
    if (base === "string" || base === "text") {
      if (typeof value !== "string") return `${id}: "${key}" must be text.`;
      if (base === "string" && !value.length) return `${id}: "${key}" must not be empty.`;
      continue;
    }
    if (base === "edits") {
      if (!Array.isArray(value)) return `${id}: "${key}" must be a list of edits.`;
      for (const item of value as unknown[]) {
        const edit = item as { noteId?: unknown; content?: unknown } | null;
        if (!edit || typeof edit.noteId !== "string" || !edit.noteId.length) {
          return `${id}: every edit in "${key}" needs a note id.`;
        }
        if (typeof edit.content !== "string") return `${id}: every edit in "${key}" needs text as its content.`;
      }
      continue;
    }
    if (base === "boolean") {
      if (typeof value !== "boolean") return `${id}: "${key}" must be true or false.`;
      continue;
    }
    if (typeof value !== "number" || !Number.isFinite(value)) return `${id}: "${key}" must be a number.`;
    if (base === "int" && !Number.isInteger(value)) return `${id}: "${key}" must be a whole number.`;
  }
  return null;
}

function snapshotOf<S extends NotesState>(state: S, next: S, ids: string[]): Inverse {
  const seen = new Set<string>();
  const notes = [];
  for (const id of ids) {
    if (seen.has(id)) continue;
    seen.add(id);
    notes.push({
      id,
      before: state.notes.find((n) => n.id === id) ?? null,
      after: next.notes.find((n) => n.id === id) ?? null,
    });
  }
  const folders = sameList(state.folders, next.folders)
    ? null
    : { before: [...state.folders], after: [...next.folders] };
  return { kind: "snapshot", notes, folders };
}

export function createRegistry<S extends NotesState>(defs: CommandDef<S>[]): Registry<S> {
  const byId = new Map<string, CommandDef<S>>();
  for (const def of defs) {
    if (byId.has(def.id)) throw new Error(`Two commands are registered as "${def.id}".`);
    if (!def.inverse && !def.affected) {
      // A command with no inverse and no affected notes could be applied and never undone, which is
      // the one thing ADR-0014 does not allow. Refuse at registration, not at the first undo.
      throw new Error(`Command "${def.id}" declares neither an inverse nor affected notes.`);
    }
    byId.set(def.id, def);
  }

  const apply = (state: S, call: CommandCall): ApplyResult<S> => {
    const def = byId.get(call.id);
    if (!def) return { ok: false, reason: `There is no command called "${call.id}".` };
    const badArgs = validateArgs(def.id, def.args, call.args);
    if (badArgs) return { ok: false, reason: badArgs };
    if (def.precheck) {
      let refusal: string | null;
      try {
        refusal = def.precheck(state, call.args);
      } catch (err) {
        return { ok: false, reason: `${def.label} could not be checked: ${message(err)}` };
      }
      if (refusal) return { ok: false, reason: refusal };
    }
    try {
      const next = def.apply(state, call.args);
      if (!next || !Array.isArray(next.notes)) {
        return { ok: false, reason: `${def.label} produced no workspace, so nothing was changed.` };
      }
      return { ok: true, state: next };
    } catch (err) {
      // Complete or refuse: a throw leaves the caller's state untouched and records nothing.
      return { ok: false, reason: `${def.label} failed: ${message(err)}` };
    }
  };

  return {
    list: () => defs.slice(),
    get: (id) => byId.get(id),
    apply,
    dispatch(state, call, hooks) {
      const def = byId.get(call.id);
      if (!def) return { ok: false, reason: `There is no command called "${call.id}".` };

      const applied = apply(state, call);
      if (!applied.ok) return applied;

      let inverse: Inverse | null = null;
      if (def.inverse) {
        try {
          inverse = def.inverse(state, call.args, applied.state);
        } catch (err) {
          // The command applied but its inverse could not be built. Refusing here would leave the
          // caller with a state it cannot reverse, so the command is refused instead: apply is pure,
          // so nothing has been committed and the caller still holds the original state.
          return { ok: false, reason: `${def.label} could not be undone, so it was not applied: ${message(err)}` };
        }
      }
      if (!inverse && !def.affected) {
        // The command applied but nothing says how to reverse it. Refuse rather than hand back a state
        // with an undo entry that would restore nothing.
        return { ok: false, reason: `${def.label} cannot be undone, so it was not applied.` };
      }
      // Which notes this call touched. Two things read it: the snapshot needs it, and the persistence
      // adapter needs it because it cannot tell one note from another in a whole-workspace replace. A
      // command that declares an exact inverse and no `affected` is diffed instead - and that diff
      // serializes every note in the workspace twice, which measured 2.61 ms per keystroke at 200 notes
      // and 23.22 ms at 2000. With no adapter attached nobody ever reads the ids, so they are worked out
      // when they are asked for, not when the command commits.
      let affectedIds: string[] | null = null;
      const idsOf = (): string[] => {
        if (affectedIds) return affectedIds;
        affectedIds = def.affected
          ? def.affected(state, call.args, applied.state)
          : inverse && inverse.kind === "snapshot"
            ? inverse.notes.map((n) => n.id)
            : changedIds(state, applied.state);
        return affectedIds;
      };
      if (!inverse) {
        // No exact inverse, so the snapshot is built from these ids: they are needed now, and a command
        // whose `affected` throws still refuses instead of committing a state it cannot reverse.
        try {
          inverse = snapshotOf(state, applied.state, idsOf());
        } catch (err) {
          return { ok: false, reason: `${def.label} could not be undone, so it was not applied: ${message(err)}` };
        }
      }

      const entry: HistoryEntry = {
        commandId: def.id,
        label: def.labelFor ? def.labelFor(state, call.args) : def.label,
        at: typeof call.args.at === "number" ? call.args.at : 0,
        forward: call,
        inverse,
        mergeKey: def.mergeKey ? def.mergeKey(call.args) : null,
      };

      let hookError: string | undefined;
      if (hooks?.afterCommit) {
        try {
          hooks.afterCommit(call, applied.state, idsOf());
        } catch (err) {
          // The command is already committed. A queue failure must not un-apply it, and it must not be
          // swallowed either: the caller gets the reason so it can be shown.
          hookError = message(err);
        }
      }
      // A getter, not a value: reading `affectedIds` is what decides whether the diff runs at all.
      const out: DispatchResult<S> = {
        ok: true,
        state: applied.state,
        entry,
        get affectedIds(): string[] {
          return idsOf();
        },
        ...(hookError === undefined ? {} : { hookError }),
      };
      return out;
    },
  };
}

/** Puts a state back the way an inverse says. Used by undo and redo, never by dispatch. */
export function applyInverse<S extends NotesState>(reg: Registry<S>, state: S, inverse: Inverse): ApplyResult<S> {
  if (inverse.kind === "command") return reg.apply(state, inverse.call);

  let notes = state.notes;
  for (const snap of inverse.notes) {
    const current = notes.find((n) => n.id === snap.id) ?? null;
    if (!sameNote(current, snap.after)) {
      // Work has happened on this note since the step being reversed. ADR-0011 invariant 1: never
      // overwrite silently. Refuse and say which note.
      const title = current?.title ?? snap.after?.title ?? snap.before?.title ?? snap.id;
      return { ok: false, reason: `"${title}" changed after that step, so it was left alone.` };
    }
    if (snap.before === null) {
      notes = notes.filter((n) => n.id !== snap.id);
    } else if (current === null) {
      notes = [...notes, snap.before];
    } else {
      notes = notes.map((n) => (n.id === snap.id ? snap.before as Note : n));
    }
  }

  let folders = state.folders;
  if (inverse.folders) {
    if (!sameList(folders, inverse.folders.after)) {
      return { ok: false, reason: "The folders changed after that step, so they were left alone." };
    }
    folders = [...inverse.folders.before];
  }
  return { ok: true, state: { ...state, notes, folders } };
}

function message(err: unknown): string {
  if (err instanceof Error && err.message) return err.message;
  return "an unknown error";
}

export type StepResult<S> =
  | { ok: true; state: S; history: History; entry: HistoryEntry }
  | { ok: false; reason: string };

/** Reverses the newest step. The history moves only if the inverse applied, so a refused undo leaves
 *  the stacks exactly as they were and the user can still try again after fixing the reason. */
export function undoLast<S extends NotesState>(reg: Registry<S>, history: History, state: S): StepResult<S> {
  const entry = peekUndo(history);
  if (!entry) return { ok: false, reason: "There is nothing to undo." };
  const applied = applyInverse(reg, state, entry.inverse);
  if (!applied.ok) return applied;
  return { ok: true, state: applied.state, history: confirmUndo(history), entry };
}

/** Replays the newest undone step. */
export function redoLast<S extends NotesState>(reg: Registry<S>, history: History, state: S): StepResult<S> {
  const entry = peekRedo(history);
  if (!entry) return { ok: false, reason: "There is nothing to redo." };
  const applied = reg.apply(state, entry.forward);
  if (!applied.ok) return applied;
  return { ok: true, state: applied.state, history: confirmRedo(history), entry };
}
