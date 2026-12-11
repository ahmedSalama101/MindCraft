/** Where an import's notes wait between being built and being committed.
 *
 *  A vault import is one undo step, and the command layer's history is built from command calls whose
 *  arguments are small values. A thousand notes are not a small value, and putting them in a command's
 *  arguments would put the whole notebook into the undo record twice: once in the call, once in the snapshot
 *  the registry builds to reverse it. So the notes wait here, keyed by a token the command carries, and the
 *  history holds only the token and the snapshot it builds from the real notes.
 *
 *  It lives for the session, which is the same lifetime as the history that can replay it. Nothing is written
 *  to the device from here, and a reload starts empty, exactly like the undo history.
 */
import type { Note } from "./notes";

export type StagedVault = { notes: Note[]; folders: string[] };

const staged = new Map<string, StagedVault>();
/** The last few only: a redo of the newest import needs its notes, and an import that was abandoned should
 *  not keep a notebook in memory for the rest of the session. */
const KEEP = 3;

export function stageVault(notes: Note[], folders: string[]): string {
  const token = `v${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`;
  staged.set(token, { notes, folders });
  for (const key of [...staged.keys()].slice(0, Math.max(0, staged.size - KEEP))) staged.delete(key);
  return token;
}

/** The staged notes for a token, without consuming them: the command reads them once to apply and again to
 *  say which notes it affected, and a redo replays it later. */
export function peekVault(token: string): StagedVault | undefined {
  return staged.get(token);
}

/** For tests, and for a caller that has decided an import will never be redone. */
export function clearStagedVaults() {
  staged.clear();
}
