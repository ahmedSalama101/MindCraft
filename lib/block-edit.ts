import { blocksOf, UNSPLIT, type Block } from "./blocks";

/** A note's text and the blocks it was split into. The pair is what `restep` takes, so the two can never be
 *  passed out of step: the blocks are the split of exactly that text. */
export type Split = { text: string; blocks: Block[] };

/** The result of one edit: the new blocks, and how many characters were handed to the lexer to get them.
 *
 *  `lexed` is the number the per-keystroke measurement reports. Zero means no parse ran at all, which is the
 *  case for ordinary typing inside a block; a positive number is the size of the window that was re-lexed,
 *  not the size of the note. */
export type Restep = { blocks: Block[]; lexed: number };

/** The kind of block whose text may end with a line ending inside it, and whose last line can therefore
 *  close the block by being typed: a fenced code block ends at a line that is three backticks. */
const CODE = "code";

/** The kind of block that holds only the line endings between two blocks. It is not editable: a caret that
 *  lands here is moved to the nearest block with text in it. */
export const SPACE = "space";

/** The index of the block containing `offset`. Blocks tile the note, so this is the last block that starts at
 *  or before the offset; an offset at the very end belongs to the last block. */
export function blockAt(blocks: Block[], offset: number): number {
  let lo = 0;
  let hi = blocks.length - 1;
  if (hi < 0) return -1;
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    if (blocks[mid].start <= offset) lo = mid;
    else hi = mid - 1;
  }
  return lo;
}

/** The block a caret at `offset` should edit: the block containing it, or, when that block is only line
 *  endings, the nearest block that holds text. A blank line between two paragraphs is not a place to type,
 *  and a caret there has to land somewhere that is. */
export function editableAt(blocks: Block[], offset: number): number {
  const i = blockAt(blocks, offset);
  if (i < 0) return -1;
  if (blocks[i].kind !== SPACE) return i;
  for (let k = i + 1; k < blocks.length; k++) if (blocks[k].kind !== SPACE) return k;
  for (let k = i - 1; k >= 0; k--) if (blocks[k].kind !== SPACE) return k;
  return i;
}

/** The note with one block's text replaced. Live preview edits a slice and dispatches the whole body, so this
 *  is the only place a block edit becomes a note edit. */
export function splice(text: string, block: Block, next: string): string {
  return text.slice(0, block.start) + next + text.slice(block.end);
}

/** The length of the common prefix and suffix of two strings, which is the smallest region that changed.
 *  The two never overlap: `prefix + suffix <= min(a.length, b.length)`. */
function common(a: string, b: string): { prefix: number; suffix: number } {
  const max = Math.min(a.length, b.length);
  let prefix = 0;
  while (prefix < max && a.charCodeAt(prefix) === b.charCodeAt(prefix)) prefix++;
  let suffix = 0;
  const rest = max - prefix;
  while (suffix < rest && a.charCodeAt(a.length - 1 - suffix) === b.charCodeAt(b.length - 1 - suffix)) suffix++;
  return { prefix, suffix };
}

/**
 * The blocks for `next`, given the split of the text it replaced.
 *
 * Three outcomes, and which one applies is decided by what the edit could have changed rather than by how
 * long the note is:
 *
 * 1. **No parse.** The edit changed characters inside one block, added and removed no line ending, and the
 *    block is not a fenced code block. A block boundary can only move at a line ending - the lexer's
 *    top-level tokens end where a blank line, a fence or a new construct starts - so an edit with no line
 *    ending in it cannot create or destroy one. The boundaries are shifted by the edit's length and every
 *    block keeps its kind. This is ordinary typing, and `lexed` is 0.
 *
 * 2. **One window.** Anything else re-lexes the changed block and one neighbour on each side, never the
 *    note. A window starts and ends on block boundaries, which are token boundaries, so lexing the window
 *    alone gives the tokens the whole note would have given for that range. `lexed` is the window's length,
 *    which does not grow with the note.
 *
 * 3. **The whole note.** Only when the window comes back as a refusal, which means the edit produced a note
 *    past the caps. `lexed` is the note's length and the result is one `UNSPLIT` block.
 *
 * A note that is already one `UNSPLIT` block stays refused without a parse: the caps are checked on every
 * edit, and re-checking them per keystroke would put the cost this design removes back on the worst note.
 * The refusal is sticky until the note is reopened.
 */
export function restep(prev: Split, next: string): Restep {
  if (next === prev.text) return { blocks: prev.blocks, lexed: 0 };
  const n = prev.blocks.length;
  if (n === 0) return next ? { blocks: blocksOf(next), lexed: next.length } : { blocks: [], lexed: 0 };
  if (n === 1 && prev.blocks[0].kind === UNSPLIT) {
    return { blocks: next ? [{ start: 0, end: next.length, kind: UNSPLIT }] : [], lexed: 0 };
  }

  const { prefix, suffix } = common(prev.text, next);
  const removed = prev.text.slice(prefix, prev.text.length - suffix);
  const inserted = next.slice(prefix, next.length - suffix);
  const delta = inserted.length - removed.length;
  const editEnd = prev.text.length - suffix;
  const first = blockAt(prev.blocks, prefix);
  const last = blockAt(prev.blocks, editEnd > prefix ? editEnd - 1 : prefix);
  const oneBlock = first === last;
  const plain = !/[\r\n]/.test(removed) && !/[\r\n]/.test(inserted);

  if (oneBlock && plain) {
    const block = prev.blocks[first];
    if (block.kind !== SPACE && block.kind !== CODE && block.kind !== UNSPLIT) {
      const blocks = prev.blocks.slice();
      blocks[first] = { start: block.start, end: block.end + delta, kind: block.kind };
      for (let k = first + 1; k < blocks.length; k++) {
        const b = blocks[k];
        blocks[k] = { start: b.start + delta, end: b.end + delta, kind: b.kind };
      }
      return { blocks, lexed: 0 };
    }
  }

  const a = Math.max(0, first - 1);
  const b = Math.min(n - 1, last + 1);
  const base = prev.blocks[a].start;
  const windowText =
    prev.text.slice(base, prefix) + inserted + prev.text.slice(editEnd, prev.blocks[b].end);
  const windowBlocks = blocksOf(windowText);
  if (!windowBlocks.length || windowBlocks.some((w) => w.kind === UNSPLIT)) {
    return { blocks: blocksOf(next), lexed: next.length };
  }

  const blocks: Block[] = prev.blocks.slice(0, a);
  for (const w of windowBlocks) blocks.push({ start: base + w.start, end: base + w.end, kind: w.kind });
  for (let k = b + 1; k < n; k++) {
    const old = prev.blocks[k];
    blocks.push({ start: old.start + delta, end: old.end + delta, kind: old.kind });
  }
  return { blocks, lexed: windowText.length };
}
