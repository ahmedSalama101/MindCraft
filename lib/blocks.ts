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
 *  bracket shapes that are not wiki links, quadratic.
 *
 *  Measured cost of the worst shapes these caps exclude, and of the worst they allow, on the reviewer's
 *  machine and on this one (Node 22.23.5 in the repo's vitest; neither is a phone). A row whose shape is
 *  refused never reaches the lexer, so its number is what the cap is preventing:
 *
 *    shape                         at the cap                    reviewer      here
 *    4,000 "[" in a solid run      MAX_BRACKETS = 4,000          ~60 ms        16.00 ms
 *    4,000 inline links "]("       MAX_PLAIN_BRACKETS = 500     ~122.69 ms     12.64 ms at 2,000
 *    4,000 lines of "[a]"          MAX_PLAIN_BRACKETS = 500      73.70 ms      --
 *    2,000 lines of "[a][b]"       MAX_PLAIN_BRACKETS = 500      70.38 ms      --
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
 *  must never be refused - is therefore too high to bound the worst shape. So there is a third counter, and
 *  it counts one thing: "[" characters that are not part of a "[[" pair. A wiki-link note scores zero on it,
 *  every other bracket shape scores its bracket count, and 500 is where that cost is still small. */

/** The most lines a note may hold outside a fenced block before it is not split. Measured above: 4,000 list
 *  lines is 21.03 ms on the reviewer's machine and 10.20 ms here. Lines inside a fence are not counted - a
 *  2 KB note that is one fenced block with 2,000 blank lines inside it lexes in 0.01 ms here, 0.16 ms on the reviewer's machine - because a fence is
 *  one token however many lines it holds. */
export const MAX_LINES = 4_000;

/** The most "[" a note may hold before it is not split: about 2,000 wiki links, the index note this feature
 *  exists for. A lexing number, not the renderer's MAX_BRACKETS_PER_PARSE, which is about a full parse. */
export const MAX_BRACKETS = 4_000;

/** The most "[" a note may hold that are not part of a "[[" pair, before it is not split. This is the shape
 *  whose cost blows up, and the opener "](" is only one example of it: 4,000 lines of "[a]" is 73.70 ms and
 *  2,000 lines of "[a][b]" is 70.38 ms on the reviewer's machine, neither of them holding a single "](". So
 *  the counter is the bracket itself, with one character of lookback and one of lookahead: a "[" that neither
 *  follows nor precedes another "[" counts, which makes a wiki-link note score zero (2,000 wiki links is
 *  9.94 ms there) and every other bracket shape score its bracket count. */
export const MAX_PLAIN_BRACKETS = 500;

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
 *  characters, the "[" that are not part of a "[[" pair (the shape whose cost is quadratic), and bytes as a
 *  backstop. Blank lines inside a fence are ignored, because a fence is one token and cheap however many
 *  blank lines it holds. */
/** Whether a note is past one of the caps, so `blocksOf` would refuse to split it. Exported for the editor:
 *  a refusal stays refused only while this is still true. */
export function overBudget(content: string): boolean {
  return tooExpensive(content);
}

function tooExpensive(content: string): boolean {
  if (content.length > MAX_CHARS) return true;
  let brackets = 0;
  let plainBrackets = 0;
  let lines = 0;
  let inFence = false;
  let lineStart = true;
  for (let i = 0; i < content.length; i++) {
    const code = content.charCodeAt(i);
    // Fenced lines are one cheap token, so nothing inside a fence is counted: a code sample full of links
    // or brackets must not refuse a note that lexes in a fraction of a millisecond.
    if (!inFence && code === 91) {
      brackets++;
      // A "[" that is neither the second of a pair nor the first of one: the bracket shapes that cost are
      // counted, and a wiki link, which is the shape this app is built on, is not.
      if (content.charCodeAt(i - 1) !== 91 && content.charCodeAt(i + 1) !== 91) plainBrackets++;
    }
    if (lineStart) {
      lineStart = false;
      const fence = fenceAt(content, i);
      if (fence) { inFence = !inFence; continue; }
      if (!inFence) lines++;
    }
    if (code === 10) lineStart = true;
  }
  return brackets > MAX_BRACKETS || plainBrackets > MAX_PLAIN_BRACKETS || lines > MAX_LINES;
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
    // A token's raw can be longer than what is left of the note: marked gives a list or a blockquote at the end
    // of a note a trailing newline the source does not have. Clamped, the invented characters fall off the end
    // instead of producing a block whose end is past the note.
    const tailEnd = Math.min(bodyEnd + tail.length, copy.length);
    if (tail) push(bodyEnd, tailEnd, "space");
    at = tailEnd;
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
