import { MAX_BRACKETS_PER_PARSE, lexBlocks } from "./markdown";

/** One block of a note: a range of the source, and what the parser called it. */
export type Block = {
  /** Offset of the block's first character. */
  start: number;
  /** Offset one past its last character, so `content.slice(start, end)` is the block's own text. */
  end: number;
  /** The top-level token type: paragraph, heading, code, list, table, blockquote, space, html...
   *  `text` is not a parser kind: it marks the whole-note block `blocksOf` returns when it refuses to split
   *  a note, and an editor can read it as "this note has no useful boundaries". */
  kind: string;
};

/** The most tokens - and so the most blocks - live preview will split a note into.
 *
 *  Measured here with the lexer alone, no inline parse: 200,000 characters of short paragraphs is 13,793
 *  tokens and about 91 ms, and every token is two blocks once the blank line after it is counted, so a note
 *  that size would be 27,586 blocks to render. This is a judgement from those measurements rather than a
 *  law, and the editor renders progressively: what the cap protects is the split and the DOM, not one frame. */
export const MAX_BLOCKS = 4_000;

/**
 * Splits a note into the blocks live preview renders.
 *
 * The boundaries are the parser's, not a second grammar's: `lexBlocks` returns the top-level tokens with no
 * inline parse, and each token's `raw` is placed in the source by a monotonic forward scan - looked for from
 * the end of the previous block, never from the start - so the pass is linear and no token is matched twice.
 *
 * The result tiles the note exactly: the ranges are ascending and contiguous, the first starts at 0, the last
 * ends at `content.length`, and joining the slices gives the input back character for character. Live preview
 * splices an edit back at `start`, so a boundary that is off by one would duplicate or drop a character at
 * the seam, with nothing on screen to say which block is wrong. `lib/blocks.test.ts` checks that property
 * over a corpus rather than trusting this comment.
 */
/** One linear pass, no allocation: the cheap question that decides whether lexing is safe at all. */
function bracketsIn(content: string): number {
  let n = 0;
  for (let i = 0; i < content.length; i++) if (content.charCodeAt(i) === 91) n++;
  return n;
}

export function blocksOf(content: string): Block[] {
  if (!content) return [];
  // The lexer has the same cliff the renderer does, and this runs on open and on every caret move. Past the
  // renderer's own reviewed bracket cap, or past the block cap, the note is one block: no boundaries means
  // nothing that can be off by one, and the editor shows the note as its source.
  if (bracketsIn(content) > MAX_BRACKETS_PER_PARSE) return [{ start: 0, end: content.length, kind: "text" }];
  const tokens = lexBlocks(content);
  if (tokens.length > MAX_BLOCKS) return [{ start: 0, end: content.length, kind: "text" }];
  const out: Block[] = [];
  let at = 0;
  for (const token of tokens) {
    const raw = token.raw ?? "";
    if (!raw) continue;
    const found = content.indexOf(raw, at);
    const tokenStart = found === -1 ? at : found;
    // A character the parser attached to no token (or a raw it rewrote) still belongs to a block: it is
    // absorbed into the block that follows it, and the last block absorbs whatever trails the note. Nothing
    // is dropped, because a dropped character is the one failure this function must never have.
    const start = tokenStart > at ? at : tokenStart;
    const end = Math.min(content.length, tokenStart + raw.length);
    if (end <= start) continue;
    // One block per top-level token, exactly as the parser gave it. A run of blank lines is a `space` token
    // and stays a block of its own: merging it into a neighbour would make a block's text differ from the
    // token it came from, and the seams live preview splices at would stop being the parser's seams. How the
    // editor treats an empty block (a spacer that moves the caret to the nearest text) is its own question.
    out.push({ start, end, kind: String(token.type) });
    at = end;
  }
  if (at < content.length) {
    const last = out[out.length - 1];
    if (last) last.end = content.length;
    else out.push({ start: 0, end: content.length, kind: "text" });
  }
  return out;
}
