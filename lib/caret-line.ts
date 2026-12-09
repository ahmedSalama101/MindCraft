/** Which line of a block a pointer belongs to, and where on that line.
 *
 *  A paragraph is drawn as one block, and a note typed with single line breaks is one block from top to
 *  bottom. So the start of a block is often the start of the note, and a pointer the browser will not place a
 *  caret for must never fall back to it: a caret that jumps there puts every keystroke at the top of the
 *  note. The line at the pointer's own height is the line the finger is on, which is where a person expects
 *  the caret to land even when the browser answers oddly or not at all.
 */

export type LineBox = { top: number; bottom: number; left: number; right: number };

/** The index of the line box nearest a height, or -1 when the block draws no lines.
 *
 *  A height above every line belongs to the first line and one below every line to the last, so a tap in the
 *  space above or below a block still lands inside it rather than outside. A height between two lines belongs
 *  to the nearer of them, and a tie goes to the earlier line.
 */
export function nearestLine(lines: LineBox[], y: number): number {
  let best = -1;
  let bestGap = Number.POSITIVE_INFINITY;
  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i];
    const gap = y < line.top ? line.top - y : y > line.bottom ? y - line.bottom : 0;
    if (gap < bestGap) {
      best = i;
      bestGap = gap;
    }
  }
  return best;
}

/** A horizontal position on a line, one pixel inside either end so the point stays on the line it came from. */
export function clampX(x: number, line: LineBox): number {
  const left = line.left + 1;
  const right = Math.max(left, line.right - 1);
  return Math.min(Math.max(x, left), right);
}

/** The line boxes a block draws, given the boxes a range over it reports.
 *
 *  A range over a block also reports the block's own box, which spans every line and would answer for all of
 *  them, so a box taller than `tallest` is not a line. A line carrying a bold run or a link reports one box
 *  per run, so boxes at the same height are the same line.
 */
export function lineBoxes(rects: LineBox[], tallest: number): LineBox[] {
  const lines: LineBox[] = [];
  for (const box of rects) {
    if (box.bottom - box.top <= 0 || box.bottom - box.top > tallest) continue;
    const last = lines[lines.length - 1];
    if (last && Math.abs(last.top - box.top) < 2) {
      last.left = Math.min(last.left, box.left);
      last.right = Math.max(last.right, box.right);
      last.bottom = Math.max(last.bottom, box.bottom);
      continue;
    }
    lines.push({ top: box.top, bottom: box.bottom, left: box.left, right: box.right });
  }
  return lines.sort((a, b) => a.top - b.top);
}
