import { lexBlocks } from "./markdown";

/** One block of a note: a range of the source, and what the parser called it. */
export type Block = {
  /** Offset of the block's first character. */
  start: number;
  /** Offset one past its last character, so `content.slice(start, end)` is the block's own text. */
  end: number;
  /** The top-level token type: paragraph, heading, code, list, table, blockquote, space, html...
   *  `UNSPLIT` is not a token type: it marks the whole-note block `blocksOf` returns when it refuses to
   *  split a note. Compare against the constant, never a literal. */
  kind: string;
};

/** The kind of the single block `blocksOf` returns when it refuses to split a note. */
export const UNSPLIT = "unsplit";

/** These caps are an upper bound on what the editor will try to split, not a promise about how long the
 *  split takes. They exist so a note that would be pathological falls back to source instead of hanging the
 *  tab; they do not bound the cost inside a frame, because the lexer's cost is shape-dependent and, for
 *  inline links, quadratic.
 *
 *  Measured worst cases at the caps, on the reviewer's machine and on this one (Node 22.23.5 in the repo's
 *  vitest; neither is a phone):
 *
 *    shape                         at the cap                    reviewer      here
 *    4,000 "[" in a solid run      MAX_BRACKETS = 4,000          ~60 ms        16.00 ms
 *    4,000 inline links "]("       MAX_BRACKETS = 4,000         ~122.69 ms     12.64 ms at 2,000
 *    4,000 lines of "- a"          MAX_LINES = 4,000             21.03 ms      10.20 ms
 *    4,000 lines of prose          MAX_LINES = 4,000             --             5.47 ms
 *    2,000 wiki links              MAX_BRACKETS = 4,000          --             1.07 ms
 *    2,000 paragraphs              MAX_BLOCKS = 4,000            --             1.58 ms
 *
 *  Which cap bites first depends on the shape. A paragraph-heavy note hits MAX_BLOCKS before MAX_LINES,
 *  because a blank line is a block of its own: 2,000 paragraphs is 3,999 blocks and splits, 2,001 refuses.
 *  A note of long lines hits MAX_LINES; a note of links or brackets hits the bracket cap.
 *
 *  A cap high enough for the notes this app is for - an index note with 2,000 wiki links costs 1.07 ms and
 *  must never be refused - is therefore too high to bound the worst shape. That is why the inline-link
 *  counter below exists: it targets the shape that actually blows up and leaves wiki links alone. */

/** The most lines a note may hold outside a fenced block before it is not split. Measured above: 4,000 list
 *  lines is 21.03 ms on the reviewer's machine and 10.20 ms here. Lines inside a fence are not counted - a
 *  2 KB note that is one fenced block with 2,000 blank lines inside it lexes in 0.16 ms - because a fence is
 *  one token however many lines it holds. */
export const MAX_LINES = 4_000;

/** The most "[" a note may hold before it is not split: about 2,000 wiki links, the index note this feature
 *  exists for. A lexing number, not the renderer's MAX_BRACKETS_PER_PARSE, which is about a full parse. */
export const MAX_BRACKETS = 4_000;

/** The most inline-link openers "](" a note may hold before it is not split. This is the shape whose cost is
 *  quadratic in the lexer: 500 is 1.39 ms here and 4.93 ms on the reviewer's machine, 1,000 is 13.66 ms
 *  there, 4,000 is 122.69 ms there. Capped where the cost is still small, and it leaves a wiki-link index
 *  note untouched, because "[[Note]]" has no "](" in it. */
export const MAX_INLINE_LINKS = 500;

/** The most characters a note may hold before it is not split. A backstop, not the load-bearing bound: it has
 *  to stay above the 200,000-character single paragraph the plan requires live preview to open (one line,
 *  about 8.5 ms), so it sits where a single line stops being cheap. */
export const MAX_CHARS = 512 * 1024;

/** The most blocks a note may split into, checked after lexing. With MAX_LINES in front of it this is a
 *  guard, not the main bound. */
export const MAX_BLOCKS = 4_000;

const whole = (content: string): Block[] => [{ start: 0, end: content.length, kind: UNSPLIT }];

/** One linear pass, no allocation, before any lexing: is this note too expensive to split at all?
 *
 *  Every bound here was measured, and the pass counts the shapes that cost: lines outside fences, "["
 *  characters, inline-link openers (the one shape whose cost is quadratic), and bytes as a backstop. Blank
 *  lines inside a fence are ignored, because a fence is one token and cheap however many blank lines it
 *  holds. */
function tooExpensive(content: string): boolean {
  if (content.length > MAX_CHARS) return true;
  let brackets = 0;
  let inlineLinks = 0;
  let lines = 0;
  let inFence = false;
  let lineStart = true;
  for (let i = 0; i < content.length; i++) {
    const code = content.charCodeAt(i);
    if (code === 91) brackets++;
    else if (code === 93 && content.charCodeAt(i + 1) === 40) inlineLinks++;
    if (lineStart) {
      lineStart = false;
      const fence = fenceAt(content, i);
      if (fence) { inFence = !inFence; continue; }
      if (!inFence) lines++;
    }
    if (code === 10) lineStart = true;
  }
  return brackets > MAX_BRACKETS || inlineLinks > MAX_INLINE_LINKS || lines > MAX_LINES;
}

/** True when a line starting at `i` opens or closes a fence: three or more backticks or tildes. */
function fenceAt(content: string, i: number): boolean {
  const ch = content[i];
  if (ch !== "`" && ch !== "~") return false;
  let n = 0;
  while (content[i + n] === ch) n++;
  return n >= 3;
}

/** The note with every CRLF and lone CR turned into one \n, plus a map from an offset in that copy back to
 *  the note (`toSource[k]` is the note's offset for copy offset k, and `toSource[copy.length]` is the note's
 *  length).
 *
 *  `marked` normalises line endings inside the lexer, so a raw from a note with CRLF never appears in the
 *  note as written: the scan would fail to place it and invent a boundary, and the drift would cascade - a
 *  fenced block cut mid-statement and a stray ";" block. Lexing a normalised copy and mapping the offsets
 *  back keeps the note's bytes untouched and the boundaries the parser's. */
function normalise(content: string): { copy: string; toSource: number[] } {
  const toSource: number[] = [];
  let copy = "";
  for (let i = 0; i < content.length; i++) {
    const ch = content[i];
    if (ch === "\r") {
      toSource.push(i);
      copy += "\n";
      if (content[i + 1] === "\n") i++;
    } else {
      toSource.push(i);
      copy += ch;
    }
  }
  toSource.push(content.length);
  return { copy, toSource };
}

/**
 * Splits a note into the blocks live preview renders.
 *
 * The boundaries are the parser's, not a second grammar's: `lexBlocks` returns the top-level tokens with no
 * inline parse, and each token's raw is placed by a monotonic forward scan - looked for from the end of the
 * previous block, never from the start - so the pass is linear and no token is matched twice.
 *
 * Two rules hold for the result, and `lib/blocks.test.ts` checks both over a corpus rather than trusting this
 * comment. The ranges tile the note: ascending and contiguous, the first at 0, the last at `content.length`,
 * and joining the slices gives the input back character for character - live preview splices an edit back at
 * `start`, so a boundary off by one would duplicate or drop a character at the seam. And a block's text never
 * ends with a line ending: `marked` gives a heading raw its blank line, a paragraph raw none, and a list at the
 * end of a note a newline the source does not have, so the trailing line endings are split off into a `space`
 * block of their own, which is not editable.
 *
 * Refusals, each returned as one block of kind `UNSPLIT` covering the whole note: a note past the line, byte
 * or bracket budget, more blocks than the cap, or a raw the source does not contain. A guessed boundary is
 * not acceptable; a refusal is.
 *
 * REQUIREMENT ON THE EDITOR, and it is not optional: an `UNSPLIT` note must say so on screen, the way read
 * mode already says "This note is long, so it is drawn in parts" - a short line above the source saying live
 * preview is off for this note because it is too large. The caps are far past any note a person writes, so a
 * refusal is a genuine edge case; that makes the line more important, not less, because a silent fallback
 * looks exactly like a feature that is broken, which is the complaint this feature exists to answer.
 */
export function blocksOf(content: string): Block[] {
  if (!content) return [];
  if (tooExpensive(content)) return whole(content);

  const { copy, toSource } = normalise(content);
  const tokens = lexBlocks(copy);
  if (tokens.length > MAX_BLOCKS) return whole(content);

  const out: Block[] = [];
  const push = (start: number, end: number, kind: string) => {
    if (end > start) out.push({ start: toSource[start], end: toSource[end], kind });
  };
  let at = 0;
  for (const token of tokens) {
    const raw = token.raw ?? "";
    if (!raw) continue;
    const body = raw.replace(/[\r\n]+$/, "");
    const tail = raw.slice(body.length);
    let needle = body;
    let found = body ? copy.indexOf(needle, at) : at;
    if (body && found === -1) {
      // A raw the parser rewrote: a list item at the end of a note gets a newline the source does not have,
      // and a line ending can be followed by a space that the raw does not carry. Trimmed, it is found, and
      // the characters the raw dropped fall into the tail below.
      needle = body.trimEnd();
      found = copy.indexOf(needle, at);
    }
    // Still not in the source: refuse rather than invent a boundary the parser never drew.
    if (body && found === -1) return whole(content);
    const bodyEnd = found + needle.length;
    push(at, bodyEnd, String(token.type));
    if (tail) push(bodyEnd, bodyEnd + tail.length, "space");
    at = bodyEnd + tail.length;
  }
  if (!out.length) return whole(content);
  if (at < copy.length) {
    // Whatever trails the last token: line endings are a space block of their own, anything else is absorbed
    // into the last block so no character is lost.
    const rest = copy.slice(at);
    if (/^\s+$/.test(rest)) push(at, copy.length, "space");
    else out[out.length - 1].end = content.length;
  }
  return out;
}
