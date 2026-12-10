import type { CommandDef } from "./types";
import { labelFor, type Binding } from "./keymap";

/** The palette's matching rules, as functions.
 *
 *  The palette is the one place a person types three letters and expects the thing they meant, so the
 *  ordering has to be predictable and testable rather than whatever `includes` happened to return. Every
 *  rule here is a tier: a match that starts the label beats one in the middle, which beats one that only
 *  appears in the hint, which beats a loose subsequence. Within a tier the order the caller gave is kept,
 *  so the same query always produces the same list.
 *
 *  The same pass says which characters matched, because the list marks them. Ranges come back in the
 *  coordinates of the string the person reads, not of the folded string the matcher compares, so a mark
 *  lands on the letter it came from even when folding changed that letter.
 */

export type PaletteItem = {
  /** Stable identity, so React keys do not change between renders. */
  key: string;
  label: string;
  hint?: string;
  /** The shortcut as a person types it, when the command has one. */
  shortcut?: string | null;
};

/** The tiers, best first. Exported so a test can name them instead of asserting magic numbers. */
export const TIER = {
  exact: 0,
  prefix: 1,
  word: 2,
  contains: 3,
  hint: 4,
  subsequence: 5,
} as const;

/** A half-open span of the string as written: `[start, end)` in UTF-16 units of that string. */
export type Range = readonly [start: number, end: number];

/* ------------------------------------------------------------------------------------------------
 * Folding: what the matcher compares
 * ---------------------------------------------------------------------------------------------- */

/** A label, or a query, folded for comparison, with a way back to the characters it came from.
 *
 *  Folding is not `toLowerCase` alone. Arabic is written without its short vowels and with three
 *  spellings of alef, so someone typing "احمد" means "أحمد": a matcher that compares code points finds
 *  nothing there and the palette looks broken in the language half his notes are in. The folds below
 *  change no meaning - alef with any hamza to bare alef, alef maqsura to ya, ta marbuta to ha, waw and ya
 *  with hamza to their bare letter, and the Persian and Urdu yeh and kaf to the Arabic ones.
 *
 *  The marks carry no letter of their own (the short vowels, the Quranic annotations, the tatweel that
 *  only stretches a join, the two zero-width joiners that only shape a neighbour), so they are dropped:
 *  nobody types them into a search box.
 *
 *  `at` and `end` are the span of the original string each folded character came from, which is what lets
 *  a match on folded text be reported against the text on screen. `chars` holds one entry per code point:
 *  the matchers walk it rather than the string, because a string index is a UTF-16 unit and an emoji in a
 *  note title is two of them.
 */
export type Prepared = {
  text: string;
  chars: readonly string[];
  at: readonly number[];
  end: readonly number[];
};

const FOLD: Record<string, string> = {
  "أ": "ا", "إ": "ا", "آ": "ا", "ٱ": "ا",
  "ى": "ي", "ئ": "ي", "ؤ": "و", "ة": "ه",
  "ی": "ي", "ک": "ك", "ۀ": "ه", "ﻻ": "لا",
};

/** Arabic marks that stand for no letter of their own: harakat, superscript alef, Quranic annotation
 *  marks, tatweel, and the zero-width joiners. */
const MARK = /^[\u0610-\u061A\u0640\u064B-\u065F\u0670\u06D6-\u06ED\u200C\u200D]$/;

/** The characters the palette treats as a word break, the same set the old split used. */
const SEPARATOR = /^[\s\-_/·]+$/;

export function prepare(raw: string): Prepared {
  const chars: string[] = [];
  const at: number[] = [];
  const end: number[] = [];
  let index = 0;
  for (const ch of raw) {
    const start = index;
    index += ch.length;
    if (MARK.test(ch)) continue;
    const folded = (FOLD[ch] ?? ch).toLowerCase();
    // `toLowerCase` can return more than one character ("İ" does), and a ligature folds to two: each
    // folded character points back at the one original it came from.
    for (const c of folded) {
      chars.push(c);
      at.push(start);
      end.push(index);
    }
  }
  return { text: chars.join(""), chars, at, end };
}

/** Where each word of a prepared string starts and ends, in folded character positions. */
function wordsOf(p: Prepared): { start: number; end: number }[] {
  const out: { start: number; end: number }[] = [];
  let start = -1;
  for (let i = 0; i <= p.chars.length; i++) {
    const sep = i === p.chars.length || SEPARATOR.test(p.chars[i]);
    if (sep) {
      if (start !== -1) { out.push({ start, end: i }); start = -1; }
    } else if (start === -1) start = i;
  }
  return out;
}

/** Whether `needle` sits at `from` in `hay`. */
function startsAt(hay: Prepared, needle: Prepared, from: number): boolean {
  if (from + needle.chars.length > hay.chars.length) return false;
  for (let i = 0; i < needle.chars.length; i++) if (hay.chars[from + i] !== needle.chars[i]) return false;
  return true;
}

/** The first place `needle` appears in `hay`, or -1. */
function indexOfChars(hay: Prepared, needle: Prepared): number {
  if (!needle.chars.length) return 0;
  const last = hay.chars.length - needle.chars.length;
  for (let i = 0; i <= last; i++) if (startsAt(hay, needle, i)) return i;
  return -1;
}

/** Each character of `needle` found in order in `hay`, with the number of characters skipped between
 *  them. The gaps are what separate a tight loose match from a scattered one. */
function subsequence(hay: Prepared, needle: Prepared): { ranges: Range[]; gaps: number } | null {
  const ranges: Range[] = [];
  let gaps = 0;
  let from = 0;
  let after = -1;
  for (const ch of needle.chars) {
    const found = hay.chars.indexOf(ch, from);
    if (found === -1) return null;
    if (after !== -1) gaps += found - after;
    ranges.push([found, found + 1]);
    after = found + 1;
    from = found + 1;
  }
  return { ranges, gaps };
}

/** Folded positions back to the spans of the string a person is reading. */
function toOriginal(p: Prepared, ranges: readonly Range[]): Range[] {
  return ranges.map(([start, end]) => [p.at[start], p.end[end - 1]] as Range);
}

/* ------------------------------------------------------------------------------------------------
 * Matching
 * ---------------------------------------------------------------------------------------------- */

export type Match = {
  tier: number;
  /** Where the matched characters are: in the label, or in the hint beside it. */
  where: "label" | "hint";
  ranges: Range[];
  /** Characters skipped between the matched ones. Only the loose tier produces any, and there it puts a
   *  tight match ("nwnt" over "New note") above a scattered one that scored the same tier. */
  gaps: number;
};

function matchPrepared(item: { label: string; hint?: string }, q: Prepared): Match | null {
  const label = prepare(item.label);
  if (!q.chars.length) return { tier: TIER.exact, where: "label", ranges: [], gaps: 0 };
  if (label.text === q.text) {
    return { tier: TIER.exact, where: "label", ranges: toOriginal(label, [[0, label.chars.length]]), gaps: 0 };
  }
  if (startsAt(label, q, 0)) {
    return { tier: TIER.prefix, where: "label", ranges: toOriginal(label, [[0, q.chars.length]]), gaps: 0 };
  }
  const word = wordsOf(label).find((w) => startsAt(label, q, w.start));
  if (word) {
    return { tier: TIER.word, where: "label", ranges: toOriginal(label, [[word.start, word.start + q.chars.length]]), gaps: 0 };
  }
  const inside = indexOfChars(label, q);
  if (inside !== -1) {
    return { tier: TIER.contains, where: "label", ranges: toOriginal(label, [[inside, inside + q.chars.length]]), gaps: 0 };
  }
  if (item.hint) {
    const hint = prepare(item.hint);
    const hintAt = indexOfChars(hint, q);
    if (hintAt !== -1) {
      return { tier: TIER.hint, where: "hint", ranges: toOriginal(hint, [[hintAt, hintAt + q.chars.length]]), gaps: 0 };
    }
  }
  const loose = subsequence(label, q);
  if (loose) return { tier: TIER.subsequence, where: "label", ranges: toOriginal(label, loose.ranges), gaps: loose.gaps };
  return null;
}

/** How one item matches a query, or null when it does not match at all. */
export function matchItem(item: { label: string; hint?: string }, query: string): Match | null {
  return matchPrepared(item, prepare(query.trim()));
}

/** The tier a single item matches at, or null when it does not match at all. */
export function tierOf(item: { label: string; hint?: string }, query: string): number | null {
  return matchItem(item, query)?.tier ?? null;
}

/** True when every character of `query` appears in `text`, in order. The last-resort tier: it is how
 *  "nwnt" finds "New note", and it is deliberately ranked below everything else so it never pushes a
 *  real match off the list. */
export function isSubsequence(text: string, query: string): boolean {
  if (!query) return true;
  let at = 0;
  for (const ch of query) {
    at = text.indexOf(ch, at);
    if (at === -1) return false;
    at += ch.length;
  }
  return true;
}

/** Filters and orders the items for a query, with where each one matched. An empty query keeps the
 *  caller's order, so the palette opens on the list the app chose to show first. */
export function rankWithMatches<T extends { label: string; hint?: string }>(
  items: readonly T[],
  query: string,
  limit = 50,
): { item: T; match: Match }[] {
  // The query is folded once for the whole list: a thousand notes and a keystroke is a thousand items.
  const q = prepare(query.trim());
  const scored: { item: T; match: Match; at: number }[] = [];
  for (let at = 0; at < items.length; at++) {
    const match = matchPrepared(items[at], q);
    if (!match) continue;
    scored.push({ item: items[at], match, at });
  }
  scored.sort((a, b) =>
    a.match.tier !== b.match.tier ? a.match.tier - b.match.tier
      : a.match.gaps !== b.match.gaps ? a.match.gaps - b.match.gaps
        : a.at - b.at,
  );
  return scored.slice(0, Math.max(limit, 0)).map((s) => ({ item: s.item, match: s.match }));
}

/** Filters and orders the items for a query. */
export function rank<T extends { label: string; hint?: string }>(items: readonly T[], query: string, limit = 50): T[] {
  return rankWithMatches(items, query, limit).map((r) => r.item);
}

/* ------------------------------------------------------------------------------------------------
 * Marking the characters that matched
 * ---------------------------------------------------------------------------------------------- */

/** Arabic letters that join to the letter after them. The rest of the alphabet (alef, dal, dhal, ra,
 *  zay, waw) and the standalone forms do not, which is why a word can be cut after them without the
 *  cut showing. */
const JOINS_FORWARD = /^[بتثجحخسشصضطظعغفقكلمنهي]$/;
const ARABIC_LETTER = /^[\u0621-\u063A\u0641-\u064A]$/;

/** Whether a boundary between `before` and `after` would break a join. Arabic is cursive: two letters in
 *  the middle of a word are drawn as one connected shape, and a span boundary between them draws the two
 *  halves in their isolated forms, which reads as a different word. Latin has no such join, so its marks
 *  stay on the exact characters. */
function joinsAcross(before: string, after: string): boolean {
  return JOINS_FORWARD.test(before) && ARABIC_LETTER.test(after);
}

/** The ranges, widened so no boundary falls inside a run of joined Arabic letters, and merged where two
 *  of them end up touching. */
function widen(text: string, ranges: readonly Range[]): Range[] {
  const out: Range[] = [];
  for (const [from, to] of ranges) {
    let start = from;
    let end = to;
    while (start > 0 && joinsAcross(text[start - 1], text[start])) start--;
    while (end < text.length && joinsAcross(text[end - 1], text[end])) end++;
    const last = out[out.length - 1];
    if (last && start <= last[1]) out[out.length - 1] = [last[0], Math.max(last[1], end)];
    else out.push([start, end]);
  }
  return out;
}

export type Segment = { text: string; hit: boolean };

/** Splits `text` into the runs a row draws: the characters that matched, and the ones that did not.
 *
 *  Ranges are widened to whole Arabic words first (see `joinsAcross`), so a query that matches the middle
 *  of an Arabic word marks that word rather than three letters of it, which is the only way to mark it
 *  without cutting the word in half on screen.
 */
export function segments(text: string, ranges: readonly Range[]): Segment[] {
  const safe = widen(text, ranges);
  if (!safe.length) return text ? [{ text, hit: false }] : [];
  const out: Segment[] = [];
  let at = 0;
  for (const [start, end] of safe) {
    if (start > at) out.push({ text: text.slice(at, start), hit: false });
    out.push({ text: text.slice(start, end), hit: true });
    at = end;
  }
  if (at < text.length) out.push({ text: text.slice(at), hit: false });
  return out;
}

/* ------------------------------------------------------------------------------------------------
 * The keyboard
 * ---------------------------------------------------------------------------------------------- */

/** What a keystroke asks the palette to do. A plain description rather than a callback, so the whole
 *  keyboard model is one function a test can walk without a browser. */
export type KeyIntent =
  | { kind: "none" }
  | { kind: "close" }
  | { kind: "back" }
  | { kind: "move"; delta: number }
  | { kind: "page"; delta: number }
  | { kind: "edge"; to: "first" | "last" }
  | { kind: "run" }
  | { kind: "trap" };

/** What `key` means in the palette.
 *
 *  `composing` is the input method's claim on the keyboard: while a candidate is being composed the Enter
 *  that accepts it is not the Enter that runs a command, and the arrows move through candidates rather
 *  than rows. Browsers disagree about how they say so - `isComposing`, a 229 keyCode, or nothing at all
 *  until composition ends - so the caller passes its own composition flag in as well.
 *
 *  `depth` is how many pages deep the palette is: Escape leaves one page before it closes the palette.
 */
export function keyIntent(
  key: string,
  state: { composing?: boolean; depth?: number; modified?: boolean } = {},
): KeyIntent {
  if (state.composing) return { kind: "none" };
  // Tab is trapped rather than handled: the rows are not tab stops, so letting focus walk would take it
  // out of the dialog and into the page behind it.
  if (state.modified) return key === "Tab" ? { kind: "trap" } : { kind: "none" };
  switch (key) {
    case "Escape": return (state.depth ?? 0) > 0 ? { kind: "back" } : { kind: "close" };
    case "ArrowDown": return { kind: "move", delta: 1 };
    case "ArrowUp": return { kind: "move", delta: -1 };
    case "PageDown": return { kind: "page", delta: 1 };
    case "PageUp": return { kind: "page", delta: -1 };
    case "Home": return { kind: "edge", to: "first" };
    case "End": return { kind: "edge", to: "last" };
    case "Enter": return { kind: "run" };
    case "Tab": return { kind: "trap" };
    default: return { kind: "none" };
  }
}

/** Moves the highlighted row, wrapping at both ends. Clamping at the edges makes the arrow keys feel
 *  broken once the list is longer than the visible area; wrapping is what a command palette does. */
export function moveSelection(index: number, delta: number, length: number): number {
  if (length <= 0) return 0;
  const from = Math.min(Math.max(index, 0), length - 1);
  return (from + (delta % length) + length) % length;
}

/** Moves the highlighted row by a page, clamped at the ends instead of wrapped.
 *
 *  Arrows wrap, because a list of five rows should not stop answering a held key. A page does not: Page Down
 *  on a list that already ends on screen has to stay at the end, and wrapping would send the highlight back
 *  to the top, which reads as a jump the person never asked for.
 */
export function pageSelection(index: number, delta: number, length: number, perPage: number): number {
  if (length <= 0) return 0;
  const from = Math.min(Math.max(index, 0), length - 1);
  const step = Math.max(1, Math.trunc(perPage)) * (delta >= 0 ? 1 : -1);
  return Math.min(Math.max(from + step, 0), length - 1);
}

/** Turns registered commands into palette rows, with the shortcut the binding table gives each one. The
 *  label comes from the command, so the palette, the undo history and the menu cannot drift apart. */
export function itemsFromCommands<S>(commands: readonly CommandDef<S>[], bindings?: Binding[]): PaletteItem[] {
  return commands.map((command) => ({
    key: "c:" + command.id,
    label: command.label,
    hint: command.id,
    shortcut: bindings ? labelFor(command.id, bindings) : null,
  }));
}
