import { UNSPLIT, type Block } from "./blocks";

/** One thing the live editor draws on its own: a whole block, or one item of a list block.
 *
 *  The boundaries still come from `blocksOf`, and a list is still one block there, because that is the
 *  boundary the split has to keep. This is the render-time view of the same ranges: a list is cut into its
 *  items so that a note of four hundred bullets is not one textarea, which is what a single block would
 *  give it. `start` and `end` are offsets into the note, as everywhere else. */
export type Unit = {
  start: number;
  end: number;
  /** The block's kind, not the item's: an item of a list is still a list as far as anything outside this
   *  module is concerned, so the mode that a block gets (source, rendered) does not depend on where in the
   *  list a unit sits. */
  kind: string;
  /** For an item of a list, the list's wrapper element: `ul` or `ol`. Undefined on a whole block. */
  wrapper?: "ul" | "ol";
  /** True on the first item of a list block, so the editor can open one `<ul>` and close it at the last. */
  first?: boolean;
  last?: boolean;
};

/** A line that starts a list item: up to three leading spaces (four is an indented code block, which the
 *  parser does not call a list), then a bullet or an ordered marker, then a space or the end of the line. */
const ITEM = /^( {0,3})([-*+]|\d{1,9}[.)])(?:[ \t]|$)/;

/** The indentation of a line, in columns, for deciding whether a marker starts a new item or a nested one. */
function indentOf(line: string): number {
  let n = 0;
  for (const ch of line) {
    if (ch === " ") n++;
    else if (ch === "\t") n += 4 - (n % 4);
    else break;
  }
  return n;
}

/** Cuts one list block into its items, as offsets into the note.
 *
 *  An item starts at a marker line whose indentation is the list's own, which is the indentation of its
 *  first item. Every other line, including a blank line and an indented block below one, belongs to the
 *  item above it: that is what makes an item's own text a thing that can be edited on its own. A nested list
 *  is more indented than its parent's marker, so it stays inside the parent item and is not a unit of its
 *  own. */
function itemsOf(content: string, block: Block): Unit[] {
  const text = content.slice(block.start, block.end);
  const lines: { start: number; end: number; text: string }[] = [];
  let at = 0;
  for (const line of text.split("\n")) {
    lines.push({ start: block.start + at, end: block.start + at + line.length, text: line });
    at += line.length + 1;
  }
  // The last line of a block has no line ending, so the loop above is one past the end for it; trimming the
  // empty tail keeps every unit inside the block.
  if (lines.length && lines[lines.length - 1].start > block.end) lines.pop();

  const starts: number[] = [];
  let base: number | null = null;
  for (let i = 0; i < lines.length; i++) {
    const m = ITEM.exec(lines[i].text);
    if (!m) continue;
    const indent = indentOf(lines[i].text);
    if (base === null) {
      base = indent;
      starts.push(i);
      continue;
    }
    if (indent === base) starts.push(i);
  }
  if (starts.length < 2) return [{ start: block.start, end: block.end, kind: block.kind }];

  const wrapper: "ul" | "ol" = /^ {0,3}\d/.test(lines[starts[0]].text) ? "ol" : "ul";
  const units: Unit[] = [];
  for (let k = 0; k < starts.length; k++) {
    const start = lines[starts[k]].start;
    // An item runs to the start of the next one, so the blank line between two items belongs to the item
    // above it. The units have to tile the note: a gap between two units is a character nothing draws.
    const end = k + 1 < starts.length ? lines[starts[k + 1]].start : block.end;
    if (end <= start) continue;
    units.push({ start, end, kind: block.kind, wrapper, first: k === 0, last: k === starts.length - 1 });
  }
  return units.length ? units : [{ start: block.start, end: block.end, kind: block.kind }];
}

/** The note as the live editor draws it: one unit per block, except that a list is one unit per item. A
 *  note `blocksOf` refused to split is one unit, and the editor draws it as one textarea, which is the same
 *  thing source mode does. */
export function unitsOf(content: string, blocks: Block[]): Unit[] {
  const units: Unit[] = [];
  for (const block of blocks) {
    if (block.kind === UNSPLIT || block.kind !== "list") {
      units.push({ start: block.start, end: block.end, kind: block.kind });
      continue;
    }
    units.push(...itemsOf(content, block));
  }
  return units;
}

/** The unit an offset falls in. An offset at a unit's last character belongs to it, and an offset past the
 *  end of the note belongs to the last unit, so a caret at the end of the note is never homeless. */
export function unitAt(units: Unit[], offset: number): number {
  if (!units.length) return -1;
  for (let i = 0; i < units.length; i++) {
    if (offset >= units[i].start && offset < units[i].end) return i;
  }
  if (offset <= units[0].start) return 0;
  return units.length - 1;
}

/** A rendered list item arrives wrapped in its own list element. Joining the items of one list back into a
 *  single `<ul>` means taking the wrapper off each one, so the items read as one list instead of a column of
 *  one-item lists. Returns the inner HTML and the tag it was wrapped in, or the input unchanged when the
 *  renderer did not produce a list at all (a paragraph, a fence, anything that is not an item). */
export function unwrapList(html: string): { tag: "ul" | "ol" | null; inner: string } {
  const m = /^\s*<(ul|ol)(?:\s[^>]*)?>([\s\S]*)<\/\1>\s*$/.exec(html);
  if (!m) return { tag: null, inner: html };
  return { tag: m[1] as "ul" | "ol", inner: m[2] };
}

/** One rendered list item, ready to sit inside a `<ul>` the editor already opened: the item's own inner
 *  HTML, and the list tag it came wrapped in. A unit the renderer did not produce a list for comes back
 *  unchanged, which is what happens when an item's text is not a list at all. */
export function unwrapItem(html: string): { tag: "ul" | "ol" | null; inner: string } {
  const outer = unwrapList(html);
  if (!outer.tag) return { tag: null, inner: html };
  const m = /^\s*<li(?:\s[^>]*)?>([\s\S]*)<\/li>\s*$/.exec(outer.inner);
  return { tag: outer.tag, inner: m ? m[1] : outer.inner };
}
