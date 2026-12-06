import { blocksOf, overBudget, UNSPLIT, type Block } from "./blocks";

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

/** The kind of block whose first two lines decide whether it is one at all. */
const TABLE = "table";

/** The kind of block that holds only the line endings between two blocks. It is not editable: a caret that
 *  lands here is moved to the nearest block with text in it. */
export const SPACE = "space";

/** The line of `text` that holds `at`, as a range. */
function lineOf(text: string, at: number): { start: number; end: number } {
  const start = text.lastIndexOf("\n", at - 1) + 1;
  const nl = text.indexOf("\n", at);
  return { start, end: nl < 0 ? text.length : nl };
}

/** The characters that make a line something other than prose when they lead it: a heading, a quote, a list
 *  item, a rule, a fence, a table row, a setext underline, a definition. */
const MARKERS = "#>-*+|`~=:";

/** Where a line's block prefix ends: up to four spaces of indentation (the fourth is what makes an indented
 *  code block, so it is part of what the line is), then any run of marker characters, then the space that
 *  makes a list marker a marker. Everything before this decides what the line is; everything after it
 *  is the line's text, and changing the text cannot change what the line is. */
function prefixEnd(line: string): number {
  let i = 0;
  while (i < 4 && (line[i] === " " || line[i] === "\t")) i++;
  let j = i;
  while (j < line.length && MARKERS.includes(line[j])) j++;
  let d = i;
  while (d < line.length && line[d] >= "0" && line[d] <= "9") d++;
  if (d > i && (line[d] === "." || line[d] === ")")) j = Math.max(j, d + 1);
  // Every space after the marker, not one: a list item's content indent is set by how much whitespace follows
  // its marker, and that indent decides whether an indented block after a blank line belongs to the item. One
  // space added to the marker can therefore move a boundary two blocks away.
  while (j > i && (line[j] === " " || line[j] === "\t")) j++;
  return j;
}

/** The block prefix of the line holding `at`, as text, so the prefix before an edit can be compared with the
 *  prefix after it. */
function prefixAt(text: string, at: number): string {
  const line = text.slice(lineOf(text, at).start, lineOf(text, at).end);
  return line.slice(0, prefixEnd(line));
}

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

/** True when a code block's own text ends with a closing fence. A fence that is still open swallows every
 *  line after it, so a window holding one cannot say where the block ends and the note has to be re-split. */
function closesItself(text: string): boolean {
  const lines = text.split("\n");
  if (lines.length < 2) return false;
  return /^(`{3,}|~{3,})$/.test(lines[lines.length - 1].trim());
}

/**
 * The blocks for `next`, given the split of the text it replaced.
 *
 * Three outcomes, and which one applies is decided by what the edit could have changed rather than by how
 * long the note is:
 *
 * 1. **No parse.** The edit is inside one block, added and removed no line ending, sits after the block
 *    prefix of its line, and leaves that prefix exactly as it was - so the line still starts the same way
 *    and the block still means the same thing. The prefix is what decides it: one character at the start of
 *    a line is a list marker, a heading, a quote, a fence or a table row, and deleting one takes it away, all
 *    with no line ending involved. The boundaries shift by the edit's length, every block keeps its kind,
 *    and `lexed` is 0. An edit that would leave its block empty never takes this path.
 *
 * 2. **One window.** Anything else re-lexes the changed block and its neighbours, widening until the blocks at
 *    both edges of the window come back exactly as they were, and re-splitting the note when they do not
 *    settle. The edges are what makes the window trustworthy: a window whose own edges reproduce has not
 *    changed what lies outside it. `lexed` is the window's length, which does not grow with the note in the
 *    ordinary case and falls back to the whole note when an edit reaches further than the window can see.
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
    // Refused stays refused while the note is still past a cap, so the caps are not re-checked on every
    // keystroke of exactly the note they exist for. A refusal that was never about size - a raw the source
    // does not contain - is not sticky: that note splits again as soon as it can.
    if (overBudget(next)) return { blocks: next ? [{ start: 0, end: next.length, kind: UNSPLIT }] : [], lexed: 0 };
    return { blocks: blocksOf(next), lexed: next.length };
  }

  const { prefix, suffix } = common(prev.text, next);
  const removed = prev.text.slice(prefix, prev.text.length - suffix);
  const inserted = next.slice(prefix, next.length - suffix);
  const delta = inserted.length - removed.length;
  const editEnd = prev.text.length - suffix;
  // A character typed at the very end of a block lands on the boundary, and the block it belongs to is the
  // one before it: the character at that offset is the line ending that ends the block, so the new text goes
  // inside the block, not into the space after it. Reading the boundary as the next block made every
  // keystroke at the end of a paragraph a window, which is where a caret sits most of the time.
  const atBoundary = prefix > 0 && blockAt(prev.blocks, prefix) !== blockAt(prev.blocks, prefix - 1);
  const first = atBoundary && removed.length === 0 ? blockAt(prev.blocks, prefix - 1) : blockAt(prev.blocks, prefix);
  const last = blockAt(prev.blocks, editEnd > prefix ? editEnd - 1 : atBoundary && removed.length === 0 ? prefix - 1 : prefix);
  const oneBlock = first === last;
  const plain = !/[\r\n]/.test(removed) && !/[\r\n]/.test(inserted);
  const block = prev.blocks[first];

  // The fast path asks what the line is, not whether a line ending moved. A single character at the start of
  // a line changes what that line is - "- " makes a list item, "#" a heading, ">" a quote, "```" a fence, "|"
  // a table row - and deleting one changes it back, with no line ending involved either way. So the edit has
  // to sit after the line's block prefix and leave that prefix exactly as it was.
  // Which line the edit is on. An insertion at the end of a block belongs to the block before it (see `first`),
  // and the line it is on is that block's last line, so the probe steps back one character for the line
  // questions only. The edit itself is still at `prefix`.
  const probe = first !== blockAt(prev.blocks, prefix) ? prefix - 1 : prefix;
  const lineStart = oneBlock && plain ? lineOf(prev.text, probe).start : 0;
  const prefixOld = oneBlock && plain ? prefixAt(prev.text, probe) : "";
  const prefixNew = oneBlock && plain ? prefixAt(next, probe) : "";
  // Strictly after the prefix, not at its end: a character typed at the first content character of a line is
  // what the line now starts with, and for a list item that is enough to change what the parser makes of the
  // lines below it. One character further in, the line's opening bytes are the ones it had.
  const keepsPrefix = oneBlock && plain && probe > lineStart + prefixOld.length && prefixOld === prefixNew;
  // And the block that comes out has to be one the splitter would produce: not empty (a caret cannot land in
  // one), not whitespace only, and not ending in a line ending - a block's text never does, the trailing line
  // endings are a `space` block of their own.
  const end = block.end + delta;
  const body = end > block.start ? next.slice(block.start, end) : "";
  const keepsText = keepsPrefix && end > block.start && !/^\s*$/.test(body) && !/^[\r\n]/.test(body) && !/[\r\n]$/.test(body);
  // A table is a table because of what its second line is, not because of a marker at the start of a line, so
  // an edit on its header or delimiter row can turn it into a paragraph. Cell edits below the delimiter row
  // cannot, and they keep the fast path.
  const tableSafe = block.kind !== TABLE || (next.slice(block.start, prefix).match(/\n/g) ?? []).length >= 2;
  // Two more shapes where what the line is lives in its whole text rather than at its start. A line of nothing
  // but rule or underline characters is a rule or a setext underline wherever the edit lands in it, and a tab
  // is indentation, which a list item reads as the start of a code block.
  const line = oneBlock && plain ? lineOf(prev.text, probe) : null;
  const lineText = line ? prev.text.slice(line.start, line.end) : "";
  const linePlain = !lineText.includes("\t") && !/^[\s#>|*+`~=:_\-.0-9]*$/.test(lineText);
  // Removing the last character of a line can leave nothing but rule or marker characters behind, and a line
  // like that is a different thing to the parser than the line it replaced: it stops being the continuation
  // of the line above it. Typing at the end of a line is not that, and neither is deleting a character from a
  // line that still has a word in it.
  const newLine = line ? next.slice(line.start, Math.max(line.start, line.end + delta)) : "";
  const lineEndSafe = !line || !(removed.length > 0 && editEnd >= line.end && /^[\s#>|*+`~=:_\-.0-9]*$/.test(newLine));
  // The line has to look like prose on both sides of the edit. A line that is only markers or rule characters,
  // that carries a tab, or that opens a fence is a line whose meaning lives in its shape, and the window path
  // is what decides those.
  const prose = (t: string) => !t.includes("\t") && !/^[\s#>|*+`~=:_\-.0-9]*$/.test(t) && /[\p{L}\p{N}]/u.test(t);
  const lineProse = !line || (prose(lineText) && prose(newLine));
  const prefixFence = !line || /[`~]{3,}/.test(prev.text.slice(line.start, line.start + prefixOld.length));
  // The mirror of the rule at the line's start, at the block's end: whitespace typed after the last character
  // of a list is a space block of its own in the split, not part of the list, so an edit that adds only
  // whitespace there has to be decided by the parser. A character typed at the end of the last item is not
  // that, and keeps the fast path.
  //
  // Known and accepted, so nobody rediscovers it and thinks it is new: an insertion that ENDS with whitespace
  // and starts before the block's end (a paste ending in a space, say) still takes the fast path and can
  // swallow that trailing space into the list. The visible effect is a paragraph gap in a state you pass
  // through while typing; the splice and the caret are right either way. Same class as the table residual.
  const listEndSafe = block.kind !== "list" || prefix < block.end || /[^ \t]/.test(inserted);

  if (keepsText && tableSafe && linePlain && lineEndSafe && lineProse && !prefixFence && listEndSafe) {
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

  // The window. An edit can merge the block it landed in with a neighbour - a line that stops being a list
  // item joins the paragraph above it - and a merge can reach past one neighbour, so the window grows until
  // its two edge blocks come back exactly as they were. When they do, the middle is what the note would give
  // for that range, because a block token only ever starts at a line start inside the window. When the edges
  // do not settle within four blocks a side, the note is re-split instead of guessed at.
  let lo = Math.max(0, first - 1);
  let hi = Math.min(n - 1, last + 1);
  for (let widen = 0; widen < 4; widen++) {
    // A blank line looks the same everywhere, so it is no evidence that the window is stable: both edges are
    // widened to blocks that have text in them, or to the ends of the note.
    while (lo > 0 && prev.blocks[lo].kind === SPACE) lo--;
    while (hi < n - 1 && prev.blocks[hi].kind === SPACE) hi++;
    const base = prev.blocks[lo].start;
    const windowText = prev.text.slice(base, prefix) + inserted + prev.text.slice(editEnd, prev.blocks[hi].end);
    const windowBlocks = blocksOf(windowText);
    if (!windowBlocks.length || windowBlocks.some((w) => w.kind === UNSPLIT)) break;
    const openFence = windowBlocks.some((w) => w.kind === CODE && !closesItself(windowText.slice(w.start, w.end)));
    if (openFence) break;

    const left = prev.blocks[lo];
    const right = prev.blocks[hi];
    const firstW = windowBlocks[0];
    const lastW = windowBlocks[windowBlocks.length - 1];
    const leftOk = lo === 0 || (firstW.kind === left.kind && firstW.end === left.end - base);
    const rightOk = hi === n - 1 || (lastW.kind === right.kind && lastW.end - lastW.start === right.end - right.start);
    if (leftOk && rightOk) {
      const blocks: Block[] = prev.blocks.slice(0, lo);
      for (const w of windowBlocks) blocks.push({ start: base + w.start, end: base + w.end, kind: w.kind });
      for (let k = hi + 1; k < n; k++) {
        const old = prev.blocks[k];
        blocks.push({ start: old.start + delta, end: old.end + delta, kind: old.kind });
      }
      return { blocks, lexed: windowText.length };
    }
    if (lo === 0 && hi === n - 1) break;
    lo = Math.max(0, lo - 1);
    hi = Math.min(n - 1, hi + 1);
  }
  return { blocks: blocksOf(next), lexed: next.length };
}
