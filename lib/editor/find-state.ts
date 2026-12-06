import { findAll, type FindOptions, type Match } from "./find";
import { regexMatches, type RegexScan } from "./regex";

/** The find bar's state, as a value the component holds and these functions replace.
 *
 *  All of it lives here rather than in the component or in `App.tsx`: the bar is a small view over this
 *  record, so the behaviour that matters (which match is current, what "3 of 12" says, where the caret
 *  goes, what happens at the last match) is testable without a DOM.
 *
 *  `current` is an index into the match list, and it is the only field that can go stale: the text can
 *  change under it. Every read clamps it, so a stale index shows the nearest match instead of nothing.
 */

export type FindState = {
  open: boolean;
  query: string;
  replacement: string;
  caseSensitive: boolean;
  wholeWord: boolean;
  /** Regex mode. Off is literal search, unchanged; on is `lib/editor/regex.ts`. */
  regex: boolean;
  current: number;
};

export const initialFind: FindState = {
  open: false,
  query: "",
  replacement: "",
  caseSensitive: false,
  wholeWord: false,
  regex: false,
  current: 0,
};

export const optionsOf = (state: FindState): FindOptions => ({
  caseSensitive: state.caseSensitive,
  wholeWord: state.wholeWord,
});

/** Opens the bar. A query carried in from a selection starts the search; an empty one means the caller
 *  had nothing to seed, so the last query stays. That is what makes ⌘F, Esc, ⌘F return to what you were
 *  looking for instead of clearing the field every time. */
export const openFind = (state: FindState, query?: string): FindState => ({
  ...state,
  open: true,
  query: query && query.trim() ? query : state.query,
  current: 0,
});

export const closeFind = (state: FindState): FindState => ({ ...state, open: false });

export const withQuery = (state: FindState, query: string): FindState => ({ ...state, query, current: 0 });

export const withReplacement = (state: FindState, replacement: string): FindState => ({ ...state, replacement });

export const toggleCase = (state: FindState): FindState => ({ ...state, caseSensitive: !state.caseSensitive, current: 0 });

export const toggleWholeWord = (state: FindState): FindState => ({ ...state, wholeWord: !state.wholeWord, current: 0 });

/** Turning regex mode on or off restarts the match walk: the two engines do not share match lists, and
 *  keeping the index would point at a match the other engine never found. */
export const toggleRegex = (state: FindState): FindState => ({
  ...state,
  regex: !state.regex,
  // By ruling, whole-word is a literal-mode feature. Turning regex on clears it rather than leaving a
  // checkbox ticked that the engine is ignoring, which is the worst of both.
  wholeWord: state.regex ? state.wholeWord : false,
  current: 0,
});

/** The regex pass, or null when the bar is not in regex mode. The scan carries its own reason when the
 *  pattern is invalid, which is what the bar shows under the field. */
export function regexScanOf(state: FindState, text: string): RegexScan | null {
  if (!state.open || !state.regex || !state.query) return null;
  return regexMatches(text, state.query, optionsOf(state));
}

export function matchesOf(state: FindState, text: string): Match[] {
  if (!state.open || !state.query) return [];
  if (state.regex) {
    const scan = regexMatches(text, state.query, optionsOf(state));
    // An invalid pattern has no matches and one reason, and the bar shows the reason instead of a count.
    return scan.ok ? scan.matches.map((m) => ({ start: m.start, end: m.end, text: m.text })) : [];
  }
  return findAll(text, state.query, optionsOf(state));
}

const clamp = (index: number, length: number) => (length === 0 ? 0 : Math.min(Math.max(index, 0), length - 1));

export function currentOf(state: FindState, text: string): Match | null {
  const matches = matchesOf(state, text);
  if (!matches.length) return null;
  return matches[clamp(state.current, matches.length)];
}

/** Moves `delta` matches, wrapping at both ends. Wrapping is the behaviour people expect from a find
 *  bar: the last match's "next" is the first one, not a dead button. */
export function step(state: FindState, text: string, delta: number): FindState {
  const matches = matchesOf(state, text);
  if (!matches.length) return { ...state, current: 0 };
  const from = clamp(state.current, matches.length);
  const next = (from + delta % matches.length + matches.length) % matches.length;
  return { ...state, current: next };
}

/** Where the caret should sit to select the current match, or null when there is nothing to select. */
export function caretFor(state: FindState, text: string): { start: number; end: number } | null {
  const match = currentOf(state, text);
  return match ? { start: match.start, end: match.end } : null;
}

/** What the bar shows next to the buttons: "3 of 12", "0 of 0" when nothing matches, and nothing at all
 *  before a query is typed. */
export function summary(state: FindState, text: string): string {
  if (!state.query) return "";
  const matches = matchesOf(state, text);
  if (!matches.length) return "0 of 0";
  return `${clamp(state.current, matches.length) + 1} of ${matches.length}`;
}

/** The query to start with when the bar opens from a selection: the selected text, trimmed to one line so
 *  a whole paragraph cannot become the search. */
export function seedQuery(text: string, start: number, end: number): string {
  if (end <= start) return "";
  const selected = text.slice(start, end);
  const line = selected.split("\n")[0];
  return line.trim().slice(0, 120);
}
