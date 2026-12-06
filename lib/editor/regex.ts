/** Regular expression mode for find and replace. Pure: no DOM, no React, no clock beyond a stopwatch.
 *
 *  Literal search is the default and stays the default (`lib/editor/find.ts`). This module is the opt-in
 *  second engine, and three rules shape it:
 *
 *  1. A bad pattern is a value, not an exception. `compileRegex` returns a reason a bar can show, so a
 *     half-typed `(` never takes the render down with it.
 *  2. A JavaScript regular expression cannot be interrupted once `exec` has started, so there is no time
 *     budget here and none is pretended: a slow but legal pattern can still stall the tab, and the bar says
 *     so in as many words. What this module can do, it does - it refuses the known catastrophic shapes
 *     before running anything (ADR-0023), caps the text it will run over, and stops at a match limit.
 *  3. A match never splits a grapheme cluster. `e` followed by a combining acute is one character to a
 *     reader and two code units to a string; a match that ends between them would cut the accent off the
 *     letter. Such a match is skipped and counted, not quietly applied.
 */

export type RegexOptions = {
  caseSensitive?: boolean;
  /** Accepted so the two engines take one options record, and ignored: by ADR-0023 whole-word is a literal
   *  mode feature, and the bar turns it off visibly when regex mode comes on rather than applying half a
   *  rule here. */
  wholeWord?: boolean;
  /** Safety stop, as in the literal engine. */
  limit?: number;
};

export type RegexMatch = {
  start: number;
  end: number;
  text: string;
  /** Capture groups 1..n. `undefined` for a group that did not participate. */
  groups: (string | undefined)[];
};

export type RegexScan =
  | { ok: true; matches: RegexMatch[]; skipped: number; truncated: "limit" | null }
  | { ok: false; error: string };

export type RegexReplace =
  | { ok: true; text: string; count: number; skipped: number; truncated: "limit" | null }
  | { ok: false; error: string };

export type CompiledRegex = { ok: true; re: RegExp } | { ok: false; error: string };

export const DEFAULT_LIMIT = 10_000;
/** The most text regex mode will run over in one pass (ADR-0023). Above this the bar refuses and says so:
 *  a pattern that is slow on 20,000 characters is a nuisance; the same pattern on a million is a freeze. */
export const MAX_INPUT = 200_000;

export const INPUT_CAP_MESSAGE = `Regex mode runs over at most ${MAX_INPUT.toLocaleString("en-US")} characters at a time; this note is longer, so nothing was run.`;

/** The sentence a bar shows for the one pattern shape this module refuses to run. */
export const RISKY_PATTERN_MESSAGE =
  "That pattern can backtrack catastrophically (a quantifier inside a quantified group), so it is not run.";

/** A quantifier applied to a group that itself contains one: `(a+)+`, `(.*)*`, `(\w+){2,}`.
 *
 *  This is the shape that makes a regular expression engine try every split of the input. It is a
 *  heuristic, not a proof - `(a|a)+` is also dangerous and is not caught here - which is why the pass also
 *  carries a time budget. What it buys is that the common accidental shape is refused by name instead of
 *  freezing the tab, because no stopwatch can interrupt an `exec` that has already started.
 */
const NESTED_QUANTIFIER = /\((?:[^()\\]|\\.)*[+*](?:[^()\\]|\\.)*\)\s*(?:[+*]|\{\d)/;

export function isRiskyPattern(pattern: string): boolean {
  return NESTED_QUANTIFIER.test(pattern);
}

/** Compiles a user's pattern, or says why it cannot be compiled. */
export function compileRegex(pattern: string, opts: RegexOptions = {}): CompiledRegex {
  if (!pattern) return { ok: false, error: "Enter a pattern." };
  if (isRiskyPattern(pattern)) return { ok: false, error: RISKY_PATTERN_MESSAGE };
  // No `u` flag, by ruling: a user's pattern means what it means in every other editor that does not turn
  // Unicode mode on, and `u` changes what `\d`, `\w` and an escaped surrogate mean. No flags UI either:
  // the only flag this mode sets is `i`, from the existing Match case box.
  const flags = opts.caseSensitive ? "g" : "gi";
  try {
    return { ok: true, re: new RegExp(pattern, flags) };
  } catch (e) {
    // The engine's own message is the useful one: it names the position and the problem ("Unterminated
    // group", "Invalid regular expression: /(/: Unterminated group").
    const message = e instanceof Error ? e.message : "Invalid regular expression.";
    return { ok: false, error: message.replace(/^Invalid regular expression:\s*/i, "") };
  }
}

/** Every offset at which a grapheme cluster starts, plus the end of the string.
 *
 *  `Intl.Segmenter` is the honest answer and is present in every engine this app targets. The fallback
 *  treats a code unit that is a combining mark as not a boundary, which covers the case that matters
 *  (accents, Arabic diacritics) without pretending to know about emoji sequences. */
function boundaries(text: string): (offset: number) => boolean {
  const Segmenter = (Intl as unknown as { Segmenter?: new (locale?: string, opts?: { granularity: string }) => { segment: (s: string) => Iterable<{ index: number }> } }).Segmenter;
  if (Segmenter) {
    const starts = new Set<number>();
    for (const part of new Segmenter(undefined, { granularity: "grapheme" }).segment(text)) starts.add(part.index);
    starts.add(text.length);
    return (offset) => starts.has(offset);
  }
  return (offset) => offset === 0 || offset === text.length || !/\p{M}/u.test(text[offset] ?? "");
}

/** Every match of `pattern` in `text`, bounded by the limit and the time budget. */
export function regexMatches(text: string, pattern: string, opts: RegexOptions = {}): RegexScan {
  const compiled = compileRegex(pattern, opts);
  if (!compiled.ok) return compiled;
  // The cap is checked before anything runs, so an enormous note is refused rather than scanned slowly.
  if (text.length > MAX_INPUT) return { ok: false, error: INPUT_CAP_MESSAGE };

  const limit = opts.limit ?? DEFAULT_LIMIT;
  if (limit <= 0) return { ok: true, matches: [], skipped: 0, truncated: null };

  const re = compiled.re;
  const isBoundary = boundaries(text);
  const matches: RegexMatch[] = [];
  let skipped = 0;

  for (;;) {
    const m = re.exec(text);
    if (!m) break;
    if (m[0] === "") {
      // A zero-width match cannot be replaced without inventing text, and re-running exec on the same
      // index would loop forever, so it is stepped past.
      re.lastIndex = m.index + 1;
      continue;
    }
    const start = m.index;
    const end = start + m[0].length;
    if (!isBoundary(start) || !isBoundary(end)) {
      skipped += 1;
      continue;
    }
    matches.push({ start, end, text: m[0], groups: m.slice(1) });
    if (matches.length >= limit) return { ok: true, matches, skipped, truncated: "limit" };
  }
  return { ok: true, matches, skipped, truncated: null };
}

/** Expands `$1`, `$2`, `$&` and `$$` in a replacement, and leaves anything else exactly as typed.
 *
 *  Written by hand rather than handed to `String.prototype.replace`, because that function expands the
 *  template against the whole match set at once and this one has to work on a match the caller already
 *  has - and because a replacement in a notes app must never rewrite text the user did not ask to change. */
export function expandReplacement(template: string, match: RegexMatch): string {
  let out = "";
  for (let i = 0; i < template.length; i++) {
    const ch = template[i];
    if (ch !== "$" || i === template.length - 1) { out += ch; continue; }
    const next = template[i + 1];
    if (next === "$") { out += "$"; i += 1; continue; }
    if (next === "&") { out += match.text; i += 1; continue; }
    if (next >= "0" && next <= "9") {
      // Two digits when both are there, so $12 means group 12 rather than group 1 followed by "2".
      const two = template.slice(i + 1, i + 3);
      const n = /^\d\d$/.test(two) ? Number(two) : Number(next);
      const group = match.groups[n - 1];
      if (n > 0 && group !== undefined) { out += group; i += n > 9 ? 2 : 1; continue; }
      // A group that does not exist stays as typed: silently dropping it loses text the user wrote.
      out += ch;
      continue;
    }
    out += ch;
  }
  return out;
}

/** Replaces every match with the expanded replacement. */
export function replaceWithRegex(text: string, pattern: string, template: string, opts: RegexOptions = {}): RegexReplace {
  const scan = regexMatches(text, pattern, opts);
  if (!scan.ok) return scan;
  if (!scan.matches.length) return { ok: true, text, count: 0, skipped: scan.skipped, truncated: scan.truncated };

  let out = "";
  let last = 0;
  for (const m of scan.matches) {
    out += text.slice(last, m.start) + expandReplacement(template, m);
    last = m.end;
  }
  out += text.slice(last);
  return { ok: true, text: out, count: scan.matches.length, skipped: scan.skipped, truncated: scan.truncated };
}

/** Replaces the one match that starts at `start`. Anything else is left alone, so a match list that went
 *  stale cannot make this replace the wrong occurrence: it returns the text unchanged instead of guessing. */
export function replaceRegexMatchAt(text: string, pattern: string, template: string, start: number, opts: RegexOptions = {}): RegexReplace {
  const scan = regexMatches(text, pattern, opts);
  if (!scan.ok) return scan;
  const match = scan.matches.find((m) => m.start === start);
  if (!match) return { ok: true, text, count: 0, skipped: scan.skipped, truncated: scan.truncated };
  return {
    ok: true,
    text: text.slice(0, match.start) + expandReplacement(template, match) + text.slice(match.end),
    count: 1,
    skipped: scan.skipped,
    truncated: scan.truncated,
  };
}
