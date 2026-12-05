import { findAll, type FindOptions } from "./find";

/** Replacing text, kept separate from finding it.
 *
 *  One rule shapes this whole file: the replacement is inserted exactly as typed. `$1`, `$&` and `$$` are
 *  ordinary characters here, because a note is not a template and a replacement that quietly expanded
 *  `$&` would rewrite text the user never asked to change. That is why every function below splices by
 *  the offsets `findAll` reported instead of handing the work to a string replace, which would expand
 *  them.
 *
 *  Regex replace is not here on purpose: version 1 is literal, per the find and replace decision. The
 *  seam for it is `FindOptions`, not a flag on these functions.
 */

export type Replacement = {
  /** The text after the replacement. */
  text: string;
  /** How many matches were replaced. */
  count: number;
  /** Where the caret belongs afterwards, or null when nothing was replaced. */
  caret: number | null;
};

const nothing = (text: string): Replacement => ({ text, count: 0, caret: null });

/** Replaces every match, in order. */
export function replaceAll(text: string, query: string, replacement: string, opts: FindOptions = {}): Replacement {
  const matches = findAll(text, query, opts);
  if (!matches.length) return nothing(text);
  let out = "";
  let last = 0;
  for (const m of matches) {
    out += text.slice(last, m.start) + replacement;
    last = m.end;
  }
  out += text.slice(last);
  return { text: out, count: matches.length, caret: matches[matches.length - 1].start + replacement.length };
}

/** Replaces the one match that starts at `matchStart`. Anything else is left alone, so a match list that
 *  went stale cannot make this replace the wrong occurrence: it refuses instead of guessing. */
export function replaceMatch(
  text: string,
  query: string,
  replacement: string,
  matchStart: number,
  opts: FindOptions = {},
): Replacement {
  const match = findAll(text, query, opts).find((m) => m.start === matchStart);
  if (!match) return nothing(text);
  const next = text.slice(0, match.start) + replacement + text.slice(match.end);
  return { text: next, count: 1, caret: match.start + replacement.length };
}

export type NoteChange = { id: string; title: string; count: number };

/** What a cross-note replace would change, and nothing else: no text is produced here, because the
 *  confirmation has to be answered before any note is touched. */
export type CrossNotePlan = { total: number; notes: NoteChange[] };

/** Counts the matches a replace would make in each note. A note with no match is not in the list, so the
 *  confirmation names only the notes that will actually change. */
export function planAcrossNotes(
  notes: ReadonlyArray<{ id: string; title: string; content: string }>,
  query: string,
  opts: FindOptions = {},
): CrossNotePlan {
  if (!query) return { total: 0, notes: [] };
  const changed: NoteChange[] = [];
  let total = 0;
  for (const note of notes) {
    const count = findAll(note.content, query, opts).length;
    if (!count) continue;
    changed.push({ id: note.id, title: note.title, count });
    total += count;
  }
  return { total, notes: changed };
}

/** How many note names a confirmation shows before it summarises the rest. A dialog that lists forty
 *  notes is one nobody reads. */
export const PLAN_NAME_LIMIT = 5;

const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

/** The sentence the confirmation shows. It names the notes and the counts, because a replace across
 *  notes is the one action here that changes text the user is not looking at. */
export function describePlan(plan: CrossNotePlan): string {
  if (!plan.total) return "Nothing to replace.";
  const names = plan.notes.slice(0, PLAN_NAME_LIMIT).map((n) => `"${n.title}" (${n.count})`);
  const rest = plan.notes.length - names.length;
  const list = rest > 0 ? `${names.join(", ")} and ${plural(rest, "more note", "more notes")}` : names.join(", ");
  return `Replace ${plural(plan.total, "match", "matches")} in ${plural(plan.notes.length, "note", "notes")}: ${list}?`;
}
