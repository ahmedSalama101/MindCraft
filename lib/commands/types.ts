import type { Note } from "@/lib/notes";

/** The command layer's view of a workspace.
 *
 *  Deliberately structural, not an import of the app's workspace type. Two candidates exist today
 *  (`lib/store.ts:21` and, on PR #23, `lib/startup.ts:10`) and the command layer must not pick a side:
 *  anything with these two fields is a state it can work on, so whichever type the app settles on is
 *  assignable without a change here. See the frontend map, Part 4 item 3.
 */
export type NotesState = { notes: Note[]; folders: string[] };

/** One call: which command, with which arguments. This is what a shortcut, a palette entry, a slash
 *  command or a component hands to the dispatcher, and it is what the pending-operation queue will
 *  carry once ADR-0013 lands. */
export type CommandCall = { id: string; args: Record<string, unknown> };

/** How an applied command is reversed.
 *
 *  `command` is an exact inverse: another command call that puts the state back byte for byte.
 *  `snapshot` is for commands with no exact inverse. It carries the affected notes both before and
 *  after, so a restore can refuse instead of overwriting work done since, and the folder list when the
 *  command changed folders.
 *
 *  `before: null` means the note did not exist, so restoring removes it. That is how undoing a
 *  creation works without a hard-delete command, which ADR-0011 invariant 2 does not allow.
 */
export type Inverse =
  | { kind: "command"; call: CommandCall }
  | { kind: "snapshot"; notes: NoteSnapshot[]; folders: FolderSnapshot | null };

export type NoteSnapshot = { id: string; before: Note | null; after: Note | null };

/** Folders are one list, so a snapshot keeps both sides. `after` is what lets a restore refuse when the
 *  folders have changed since the step it is reversing. */
export type FolderSnapshot = { before: string[]; after: string[] };

/** One undoable step. `forward` is what redo replays; `inverse` is what undo applies. Keeping both
 *  explicitly is what makes the typing merge work: a merge keeps the first entry's `inverse` (the text
 *  from before the first keystroke, ADR-0014:25) and replaces its `forward` with the newest call. */
export type HistoryEntry = {
  commandId: string;
  label: string;
  at: number;
  forward: CommandCall;
  inverse: Inverse;
  /** Two consecutive entries with the same non-null key may merge. Null means never merge. */
  mergeKey: string | null;
};

/** Argument types a command declares, checked before `precheck` runs. A trailing `?` means optional. */
export type ArgKind =
  | "string"   // text that must not be empty, e.g. an id or a title
  | "text"     // text that may be empty, e.g. a note body that was cleared
  | "number"
  | "int"
  | "boolean"
  | "string?"
  | "text?"
  | "number?"
  | "int?"
  | "boolean?"
  /** A list of `{ noteId, content }` pairs, for a command that changes several notes as one step. Each
   *  entry is checked the same way a single argument is: a list with a missing note id is refused, not
   *  applied with the entry silently dropped. */
  | "edits";
export type ArgSpec = Record<string, ArgKind>;
export type Args = Record<string, unknown>;

/** A registered command, per ADR-0014:21.
 *
 *  `precheck` returns a reason in words when the command must refuse, or null when it may run.
 *  `apply` is pure: it returns the new state and never writes, never mutates its input, never reads a
 *  clock or a random number. Anything non-deterministic (an id, a timestamp) arrives in the arguments,
 *  so a test can run the same call twice and get the same bytes.
 *  `inverse` returns an exact inverse when one exists. `affected` names the notes a snapshot must cover
 *  when one does not. Every command must supply one of the two; the registry refuses to register a
 *  command that supplies neither, because such a command could be applied and never undone.
 */
export type CommandDef<S> = {
  id: string;
  /** What menus and the palette call this command. */
  label: string;
  /** The label the history records, when the plain one would not say what happened. `note.delete` uses
   *  it to name the note, because "Undo Delete note" tells a person nothing about which one came back.
   *  Read at dispatch time, from the state the command is about to change; menus keep using `label`. */
  labelFor?: (state: S, args: Args) => string;
  args: ArgSpec;
  precheck?: (state: S, args: Args) => string | null;
  apply: (state: S, args: Args) => S;
  inverse?: (state: S, args: Args, next: S) => Inverse | null;
  affected?: (state: S, args: Args, next: S) => string[];
  mergeKey?: (args: Args) => string | null;
};

/** What the dispatcher hands the persistence adapter after a commit. The adapter computes the
 *  revision and enqueues it; the command layer never invents a revision number (ADR-0014:26). */
export type AfterCommit<S> = (call: CommandCall, next: S, affectedIds: string[]) => void;

export type DispatchHooks<S> = {
  afterCommit?: AfterCommit<S>;
};

export type DispatchResult<S> =
  | { ok: true; state: S; entry: HistoryEntry; affectedIds: string[]; hookError?: string }
  | { ok: false; reason: string };
