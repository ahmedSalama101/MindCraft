/** The one place a note is written.
 *
 *  CONTRACT. No code path writes a note except `runCommand`. Every command produces the next note; what
 *  this file decides is where that note goes and what has to be true for it to land. If a command ends in
 *  a state update and the app persists afterwards, the write carries no revision, the compare never
 *  happens, and two tabs can overwrite each other while every test still passes. That is the hole this
 *  file exists to close, so the rule is one function rather than an agreement in prose.
 *
 *  THE MERGE KEY. Commands with the same merge key coalesce inside the debounce window into one write,
 *  and that write carries the revision of the last commit, not the revision at the time of the first
 *  keystroke. A note body is one merge key (its id), so typing is one transaction per window rather than
 *  one per keystroke, and a later command never re-uses a revision that an earlier one already consumed.
 *
 *  ON CONFLICT. The command is DROPPED, never retried. The tab re-reads the row from the device, applies
 *  it with `applyRemoteNote`, and the person is told the note changed elsewhere. A retry is the tempting
 *  thing to add later and it is the one that turns a refusal into a lost edit, because the retry writes
 *  the stale text the refusal just protected.
 */
import type { Note } from "./notes";
import { WriteConflict } from "./store";

export type Command =
  | { kind: "note.set"; id: string; next: Note }
  | { kind: "note.remove"; id: string }
  | { kind: "folders.set"; folders: string[] };

export type CommitPorts = {
  saveNote: (note: Note, expectedRev: number | null) => Promise<number>;
  removeNoteRow: (id: string, expectedRev: number) => Promise<void>;
  saveFolders: (folders: string[], expectedRev: number | null) => Promise<number>;
};

export type CommitResult =
  | { ok: true; rev: number }
  | { ok: false; reason: "conflict" | "gone" | "storage"; message: string };

/** The key commands coalesce on: a note's own id, or the folders row. */
export function mergeKey(cmd: Command): string {
  return cmd.kind === "folders.set" ? "folders" : cmd.id;
}

/** Coalesces a command into the pending one when they share a merge key.
 *
 *  Two text edits to the same note become the later one, which already contains the earlier text, so the
 *  window is still one write. Anything that cannot be folded that way (a removal after a set) keeps its
 *  own entry, because folding it would change what the person did. */
export function coalesce(pending: Command[], cmd: Command): Command[] {
  const key = mergeKey(cmd);
  const at = pending.findIndex((p) => mergeKey(p) === key);
  if (at < 0) return [...pending, cmd];
  const prev = pending[at];
  const foldable =
    (prev.kind === "note.set" && cmd.kind === "note.set") ||
    (prev.kind === "folders.set" && cmd.kind === "folders.set");
  if (!foldable) return [...pending, cmd];
  const out = pending.slice();
  out[at] = cmd;
  return out;
}

/** Commits one command against the device, using the revision this tab last committed for that row. */
export async function runCommand(cmd: Command, revs: Record<string, number>, ports: CommitPorts): Promise<CommitResult> {
  try {
    if (cmd.kind === "note.set") {
      const rev = await ports.saveNote(cmd.next, revs[cmd.id] ?? null);
      return { ok: true, rev };
    }
    if (cmd.kind === "note.remove") {
      const expected = revs[cmd.id];
      if (expected === undefined) return { ok: false, reason: "gone", message: "This note is no longer on the device." };
      await ports.removeNoteRow(cmd.id, expected);
      return { ok: true, rev: expected };
    }
    const rev = await ports.saveFolders(cmd.folders, revs.folders ?? null);
    return { ok: true, rev };
  } catch (err) {
    if (err instanceof WriteConflict) {
      const message = err.message;
      const gone = /no longer on the device|already gone/i.test(message);
      return { ok: false, reason: gone ? "gone" : "conflict", message };
    }
    return { ok: false, reason: "storage", message: err instanceof Error ? err.message : "The change could not be saved." };
  }
}
