/** Where the live-preview markers are, for the CodeMirror prototype (proto/codemirror).
 *
 *  The note is a markdown string and the buffer *is* that string, so the preview cannot be a rendered
 *  document parsed back into text. It is a set of ranges over the text: the editor hides the markers of the
 *  line the caret is not on, and shows them again on the line it is. This module is that whole decision, and
 *  it is a pure function of the string plus the lines the selection touches, so every rule here is testable
 *  without a browser.
 *
 *  Deliberately small: single-line constructs only - headings, bold, italic, inline code, links, wikilinks.
 *  Nothing inside a fenced code block or the frontmatter block is touched. Anything that spans lines
 *  (emphasis that wraps, tables, callouts, footnotes) keeps its markers, which is honest rather than clever:
 *  a marker left visible is a small ugliness, a marker hidden in the wrong place is a wrong-looking note.
 */
import { parseFrontmatter } from "../frontmatter";

export type MarkerKind =
  | "heading"
  | "bold"
  | "italic"
  | "code"
  | "link"
  | "wikilink"
  | "quote"
  | "bullet"
  | "task"
  | "taskDone"
  | "strike"
  | "ordered";
/** A run of characters to hide while the line is not being edited. */
export type Marker = { from: number; to: number; kind: MarkerKind };
/** A run of characters that is content, not a marker, and should be drawn as its kind. */
export type Styled = { from: number; to: number; kind: Exclude<MarkerKind, "heading"> };
/** A line that is a heading, with its level, so the editor can draw it at the size it will be read at. */
export type HeadingLine = { line: number; level: number };
/** A line whose whole shape is the marker: a quote, a list item, a task. The class draws the bullet, the box
 *  or the quote rule in place of the characters that were hidden. */
export type LineKind = "quote" | "bullet" | "ordered" | "task" | "taskDone";
export type ShapedLine = { line: number; kind: LineKind };
export type Preview = { hide: Marker[]; style: Styled[]; headings: HeadingLine[]; lines: ShapedLine[] };

/** One row of the document, with the offsets the editor needs: `to` excludes the newline. */
export type Row = { from: number; to: number; text: string };

export function rowsOf(text: string): Row[] {
  const rows: Row[] = [];
  let from = 0;
  for (;;) {
    const newline = text.indexOf("\n", from);
    const to = newline === -1 ? text.length : newline;
    rows.push({ from, to, text: text.slice(from, to) });
    if (newline === -1) return rows;
    from = newline + 1;
  }
}

const FENCE = /^ {0,3}(`{3,}|~{3,})/;

/** Rows whose text is not markdown to decorate: the frontmatter block (read through the app's own parser, so
 *  there is one definition of where it ends) and every row inside a fenced code block, fences included. */
export function opaqueRows(rows: Row[], text: string): Set<number> {
  const opaque = new Set<number>();
  const front = parseFrontmatter(text);
  if (front) {
    const bodyStart = front.bodyStart;
    rows.forEach((row, index) => {
      if (row.from < bodyStart) opaque.add(index);
    });
  }
  let fence: string | null = null;
  rows.forEach((row, index) => {
    const match = FENCE.exec(row.text);
    if (fence === null) {
      if (match) {
        fence = match[1][0];
        opaque.add(index);
      }
      return;
    }
    opaque.add(index);
    if (match && match[1][0] === fence) fence = null;
  });
  return opaque;
}

const HEADING = /^ {0,3}(#{1,6})(?:[ \t]+|$)/;
/** `> ` at the start of a row, including the optional space the renderer allows. */
const QUOTE = /^ {0,3}>[ \t]?/;
/** A bullet, a numbered item, or a task box, with the indent that nests it. A task is a bullet whose content
 *  starts with a box, so it is tried first. */
const TASK = /^( {0,3})([-*+])[ \t]+\[([ xX])\][ \t]+/;
const BULLET = /^( {0,3})([-*+])[ \t]+/;
const ORDERED = /^( {0,3})(\d{1,9})[.)][ \t]+/;

/** What a row's leading marker is, and where its content starts. One row can only be one of these: a task is
 *  a bullet with a box, so the order here is the order of the tests. */
export function shapeOfLine(text: string): { kind: LineKind | "ordered"; prefixEnd: number } | null {
  return rowShape({ from: 0, to: text.length, text });
}

function rowShape(row: Row): { kind: LineKind | "ordered"; prefixEnd: number } | null {
  const task = TASK.exec(row.text);
  if (task) return { kind: task[3] === " " ? "task" : "taskDone", prefixEnd: task[0].length };
  const bullet = BULLET.exec(row.text);
  if (bullet) return { kind: "bullet", prefixEnd: bullet[0].length };
  const ordered = ORDERED.exec(row.text);
  if (ordered) return { kind: "ordered", prefixEnd: ordered[0].length };
  const quote = QUOTE.exec(row.text);
  if (quote) return { kind: "quote", prefixEnd: quote[0].length };
  return null;
}

/** `~~struck~~`, which is the one inline mark the first pass did not know. */
function strikeRanges(row: Row, start: number, end: number, hide: Marker[], style: Styled[]): void {
  let i = start;
  for (;;) {
    const open = row.text.indexOf("~~", i);
    if (open < 0 || open + 2 >= end) return;
    const close = row.text.indexOf("~~", open + 2);
    if (close < 0 || close >= end) return;
    if (close > open + 2 && !/\s/.test(row.text[open + 2]) && !/\s/.test(row.text[close - 1])) {
      hide.push({ from: row.from + open, to: row.from + open + 2, kind: "strike" });
      hide.push({ from: row.from + close, to: row.from + close + 2, kind: "strike" });
      style.push({ from: row.from + open + 2, to: row.from + close, kind: "strike" });
    }
    i = close + 2;
  }
}

function headingAt(row: Row): { level: number; prefixEnd: number } | null {
  const match = HEADING.exec(row.text);
  if (!match) return null;
  return { level: match[1].length, prefixEnd: match[0].length };
}

const wordChar = (c: string | undefined) => c !== undefined && /[\p{L}\p{N}]/u.test(c);

function runEnd(text: string, at: number, ch: string, end: number): number {
  let i = at;
  while (i < end && text[i] === ch) i += 1;
  return i;
}

/** The first run of `ch` at least `len` long at or after `from`, or -1. */
function findRun(text: string, from: number, ch: string, end: number, len: number): number {
  let i = from;
  while (i < end) {
    if (text[i] !== ch) {
      i += 1;
      continue;
    }
    let j = i;
    while (j < end && text[j] === ch) j += 1;
    if (j - i >= len) return i;
    i = j;
  }
  return -1;
}

function scanInline(text: string, start: number, end: number, rowFrom: number, hide: Marker[], style: Styled[]): void {
  let i = start;
  while (i < end) {
    const ch = text[i];
    if (ch === "`") {
      const openEnd = runEnd(text, i, "`", end);
      const ticks = openEnd - i;
      const close = findRun(text, openEnd, "`", end, ticks);
      if (close < 0) {
        i = openEnd;
        continue;
      }
      hide.push({ from: rowFrom + i, to: rowFrom + openEnd, kind: "code" });
      hide.push({ from: rowFrom + close, to: rowFrom + close + ticks, kind: "code" });
      if (close > openEnd) style.push({ from: rowFrom + openEnd, to: rowFrom + close, kind: "code" });
      i = close + ticks;
      continue;
    }
    if (ch === "[" && text[i + 1] === "[") {
      const close = text.indexOf("]]", i + 2);
      if (close < 0 || close >= end) {
        i += 2;
        continue;
      }
      const inner = text.slice(i + 2, close);
      const bar = inner.indexOf("|");
      hide.push({ from: rowFrom + i, to: rowFrom + i + 2, kind: "wikilink" });
      hide.push({ from: rowFrom + close, to: rowFrom + close + 2, kind: "wikilink" });
      if (bar >= 0) hide.push({ from: rowFrom + i + 2, to: rowFrom + i + 3 + bar, kind: "wikilink" });
      const labelFrom = bar >= 0 ? i + 3 + bar : i + 2;
      if (close > labelFrom) style.push({ from: rowFrom + labelFrom, to: rowFrom + close, kind: "wikilink" });
      i = close + 2;
      continue;
    }
    if (ch === "[") {
      const closeBracket = text.indexOf("]", i + 1);
      const opensTarget = closeBracket > 0 && closeBracket + 1 < end && text[closeBracket + 1] === "(";
      const closeParen = opensTarget ? text.indexOf(")", closeBracket + 2) : -1;
      if (closeParen > 0 && closeParen < end) {
        hide.push({ from: rowFrom + i, to: rowFrom + i + 1, kind: "link" });
        hide.push({ from: rowFrom + closeBracket, to: rowFrom + closeParen + 1, kind: "link" });
        if (closeBracket > i + 1) style.push({ from: rowFrom + i + 1, to: rowFrom + closeBracket, kind: "link" });
        i = closeParen + 1;
        continue;
      }
      i += 1;
      continue;
    }
    if (ch === "*" || ch === "_") {
      const openEnd = runEnd(text, i, ch, end);
      const length = openEnd - i;
      const next = text[openEnd];
      const before = i > start ? text[i - 1] : undefined;
      const canOpen = next !== undefined && !/\s/.test(next) && (ch !== "_" || !wordChar(before));
      const take = length >= 2 ? 2 : 1;
      const close = canOpen ? findRun(text, openEnd, ch, end, take) : -1;
      const closesCleanly = close > openEnd && !/\s/.test(text[close - 1]);
      if (!closesCleanly) {
        i = openEnd;
        continue;
      }
      const kind = take === 2 ? "bold" : "italic";
      hide.push({ from: rowFrom + i, to: rowFrom + i + take, kind });
      hide.push({ from: rowFrom + close, to: rowFrom + close + take, kind });
      style.push({ from: rowFrom + openEnd, to: rowFrom + close, kind });
      i = close + take;
      continue;
    }
    i += 1;
  }
}

/**
 * The whole preview for one document.
 *
 * `activeLines` are the 0-based lines the caret or selection touches. Their markers are not hidden, because
 * that is where the person is typing, and the line they are on is the line they are editing.
 */
export function preview(text: string, activeLines: ReadonlySet<number> = new Set()): Preview {
  const rows = rowsOf(text);
  const opaque = opaqueRows(rows, text);
  const hide: Marker[] = [];
  const style: Styled[] = [];
  const headings: HeadingLine[] = [];
  const lines: ShapedLine[] = [];
  rows.forEach((row, index) => {
    if (opaque.has(index)) return;
    const heading = headingAt(row);
    if (heading) headings.push({ line: index, level: heading.level });
    // A heading and a list marker cannot both start a row, so the heading wins and the row shape is only
    // asked for when there is no heading.
    const shape = heading ? null : rowShape(row);
    if (shape) lines.push({ line: index, kind: shape.kind === "ordered" ? "ordered" : shape.kind });
    if (activeLines.has(index)) return;
    const bodyFrom = heading ? heading.prefixEnd : shape ? shape.prefixEnd : 0;
    if (heading) hide.push({ from: row.from, to: row.from + bodyFrom, kind: "heading" });
    if (shape) {
      hide.push({ from: row.from, to: row.from + bodyFrom, kind: shape.kind });
      // A quote is a container, not a label: its `>` goes, and the rule that replaces it is the line's.
      if (shape.kind === "quote") style.push({ from: row.from, to: row.from + bodyFrom, kind: "quote" });
    }
    scanInline(row.text, bodyFrom, row.text.length, row.from, hide, style);
    strikeRanges(row, bodyFrom, row.text.length, hide, style);
  });
  // Position order, so a caller can read the list as it appears on the page and a decoration set can be built
  // from it without a second sort.
  hide.sort((a, b) => a.from - b.from);
  style.sort((a, b) => a.from - b.from);
  return { hide, style, headings, lines };
}
