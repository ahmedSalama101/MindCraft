import type { NotesState } from "./types";

/** Every note whose bytes differ between two states.
 *
 *  Two callers need this. A command with no exact inverse uses it as the snapshot scope, because it is
 *  the honest answer to "what did this touch" and it cannot go stale the way a hand-written list can.
 *  The registry uses it for the notes a call changed when the command declares an exact inverse but no
 *  `affected`, so the persistence adapter is handed a note identity instead of a whole new workspace.
 *
 *  It lives here rather than in either of them: it belongs to neither the registry nor one command file,
 *  and one definition is the point. */
export function changedIds(before: NotesState, after: NotesState): string[] {
  const a = new Map(before.notes.map((n) => [n.id, n]));
  const b = new Map(after.notes.map((n) => [n.id, n]));
  const ids = new Set<string>([...a.keys(), ...b.keys()]);
  const out: string[] = [];
  for (const id of ids) if (JSON.stringify(a.get(id)) !== JSON.stringify(b.get(id))) out.push(id);
  return out;
}
