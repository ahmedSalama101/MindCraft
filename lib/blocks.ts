import { MAX_BRACKETS_PER_PARSE, lexBlocks } from "./markdown";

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

/** The most blocks a note may split into.
 *
 *  Measured on this lexer with no inline parse: 3,000 short paragraphs is 18 KB, 6,000 tokens and about
 *  39 ms. Live preview renders a block at a time and splits once per content change, so a note past this is
 *  one block instead. This is a judgement from those measurements, not a law. */
export const MAX_BLOCKS = 4_000;

const whole = (content: string): Block[] => [{ start: 0, end: content.length, kind: UNSPLIT }];

/** One linear pass, no allocation: how many "[" the note holds. The lexer has the same cliff the renderer
 *  has - measured here, 5,000 costs ~108 ms and 20,000 costs ~1.4 s - so this decides whether lexing is
 *  safe at all, before any lexing happens. */
function bracketsIn(content: string): number {
  let n = 0;
  for (let i = 0; i < content.length; i++) if (content.charCodeAt(i) === 91) n++;
  return n;
}

/** One linear pass: how many blank-line separators the note holds.
 *
 *  Every separator costs at least two tokens, so this is a lower bound on the block count, and it is cheap
 *  enough to run before the lexer. Without it the block cap would be checked after the work it exists to
 *  bound: 18 KB of one-line paragraphs is 39 ms of lexing, all of it thrown away. */
function separatorsIn(content: string): number {
  let n = 0;
  for (let i = 1; i < content.length; i++) {
    if (content.charCodeAt(i) !== 10) continue;
    const prev = content.charCodeAt(i - 1);
    if (prev === 10) n++;
    else if (prev === 13 && content.charCodeAt(i - 2) === 10) n++;
  }
  return n;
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
 * inline parse, and each token's `raw` is placed by a monotonic forward scan - looked for from the end of
 * the previous block, never from the start - so the pass is linear and no token is matched twice.
 *
 * The result tiles the note exactly: ascending and contiguous ranges, the first at 0, the last at
 * `content.length`, and joining the slices gives the input back character for character. Live preview splices
 * an edit back at `start`, so a boundary that is off by one would duplicate or drop a character at the seam.
 * `lib/blocks.test.ts` checks that property, and that every block's text is the token it came from, over a
 * corpus.
 *
 * Three refusals, each visible to the caller as one block of kind `UNSPLIT` covering the whole note: a note
 * with more "[" than one parse may see, a note with more blank-line separators than the block cap allows,
 * and a note whose parser raw cannot be found in the source. A refusal is honest; a guessed boundary is not.
 */
export function blocksOf(content: string): Block[] {
  if (!content) return [];
  if (bracketsIn(content) > MAX_BRACKETS_PER_PARSE) return whole(content);
  if (separatorsIn(content) * 2 > MAX_BLOCKS) return whole(content);

  const { copy, toSource } = normalise(content);
  const tokens = lexBlocks(copy);
  if (tokens.length > MAX_BLOCKS) return whole(content);

  const out: Block[] = [];
  let at = 0;
  for (const token of tokens) {
    const raw = token.raw ?? "";
    if (!raw) continue;
    const found = copy.indexOf(raw, at);
    // A raw the source does not contain is not something to guess about: the block would be invented and the
    // seam would be a boundary the parser never drew. With the normalised copy above this should not fire.
    if (found === -1) return whole(content);
    // Characters the parser attached to no token are absorbed into the block that follows it, and the last
    // block takes whatever trails the note. Nothing is dropped.
    const end = Math.min(copy.length, found + raw.length);
    out.push({ start: toSource[at], end: toSource[end], kind: String(token.type) });
    at = end;
  }
  if (!out.length) return whole(content);
  if (at < copy.length) out[out.length - 1].end = content.length;
  return out;
}
