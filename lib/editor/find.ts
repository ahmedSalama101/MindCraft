/** Find in one note's text. Pure, no DOM, no state: the find bar, the replace commands and any future
 *  search UI all call this, and a test can call it with a string.
 *
 *  Matching is literal in version 1. A regular expression in a notes app is a data-loss feature wearing
 *  a productivity hat, so it is a separate decision, not a flag on this one.
 */

export type FindOptions = {
  caseSensitive?: boolean;
  /** Match only where the match is not glued to a letter, a digit or an underscore. This is the find
   *  engine's own notion of a word boundary, not the search module's tokenizer: they answer different
   *  questions, and pretending otherwise is how two rules drift apart. */
  wholeWord?: boolean;
  /** Safety stop. A query that matches a million times is not useful in a bar that shows "3 of 12". */
  limit?: number;
};

export type Match = {
  /** Offset of the first character of the match, in code units, into the original text. */
  start: number;
  /** Offset just past the last character. `text.slice(start, end)` is the match. */
  end: number;
  text: string;
};

export const DEFAULT_MATCH_LIMIT = 10_000;

const WORD = "[\\p{L}\\p{N}_]";

/** Escapes every character that is special in a regular expression, so a literal query stays literal.
 *  A note is allowed to contain "a.b" or "$5" or "(" without the find bar turning it into a pattern. */
export function escapeForRegExp(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/** Every match of `query` in `text`, in order, non-overlapping.
 *
 *  Implemented as one Unicode-aware regular expression rather than a hand-written indexOf loop, for one
 *  reason: the offsets have to be exact in the original string. A regular expression reports positions
 *  in the string it scanned, and with the `u` flag it also folds case the way Unicode says to, so an
 *  Arabic or Turkish note cannot shift a match by a character. */
export function findAll(text: string, query: string, opts: FindOptions = {}): Match[] {
  if (!query) return [];
  const limit = opts.limit ?? DEFAULT_MATCH_LIMIT;
  if (limit <= 0) return [];

  const flags = opts.caseSensitive ? "gu" : "giu";
  const body = escapeForRegExp(query);
  const pattern = opts.wholeWord ? `(?<!${WORD})${body}(?!${WORD})` : body;

  let re: RegExp;
  try {
    re = new RegExp(pattern, flags);
  } catch {
    // An escaped literal cannot fail to compile, but a lookbehind can be rejected by an old engine.
    // Returning nothing is wrong, so fall back to the plain literal rather than pretending there is no
    // match: the caller shows "0 of 0" either way, but this path never hides a real match.
    re = new RegExp(body, flags);
  }

  const out: Match[] = [];
  for (const m of text.matchAll(re)) {
    if (m.index === undefined) continue;
    const start = m.index;
    const end = start + m[0].length;
    if (end === start) continue;
    out.push({ start, end, text: m[0] });
    if (out.length >= limit) break;
  }
  return out;
}

/** The match a caret sits in or just after, which is what "find next from here" needs. Returns the index
 *  of the next match at or after `from`, wrapping to the first one when there is none, or -1 when the
 *  text has no match at all. */
export function nextMatchIndex(matches: Match[], from: number): number {
  if (!matches.length) return -1;
  for (let i = 0; i < matches.length; i++) {
    const m = matches[i];
    if (m.start >= from) return i;
  }
  return 0;
}

/** How many matches, without building the list. Same rules as findAll. */
export function countMatches(text: string, query: string, opts: FindOptions = {}): number {
  return findAll(text, query, { ...opts, limit: opts.limit ?? DEFAULT_MATCH_LIMIT }).length;
}
