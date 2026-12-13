/** Where the window is, in a list whose rows are not all the same height.
 *
 *  A virtualised list draws the rows a person can see instead of all of them, so the two questions it has
 *  to answer on every scroll are "which rows are on screen" and "how far down is row N". Both are answered
 *  from a prefix sum of the row heights: `starts[i]` is the top of row i and `starts[count]` is the whole
 *  list, so a scroll position is a binary search rather than a walk over every row.
 *
 *  Heights are measured where they can be and estimated where they cannot: a row that has never been drawn
 *  has no height yet, and an estimate that is a few pixels out only shifts the scrollbar slightly, while a
 *  list that waits for real heights before it can draw anything is a blank screen.
 */
export type RowHeights = {
  count: number;
  /** The height of row `index`, measured if it has been drawn and estimated otherwise. */
  heightAt: (index: number) => number;
};

/** The top of every row, plus the total height of the list at the end. */
export function rowStarts(heights: RowHeights): number[] {
  const starts = new Array<number>(heights.count + 1);
  starts[0] = 0;
  for (let i = 0; i < heights.count; i++) starts[i + 1] = starts[i] + Math.max(0, heights.heightAt(i));
  return starts;
}

/** The rows to draw: every row that touches the viewport, plus `overscan` rows on each side so a scroll
 *  does not outrun the window and show an empty strip while the next rows render. */
export function visibleRange(starts: number[], scrollTop: number, viewport: number, overscan = 4): { start: number; end: number } {
  const count = Math.max(0, starts.length - 1);
  if (count === 0) return { start: 0, end: 0 };
  const top = Math.max(0, scrollTop);
  const bottom = top + Math.max(0, viewport);
  // The first row whose bottom is past the top of the viewport.
  let lo = 0;
  let hi = count - 1;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (starts[mid + 1] > top) hi = mid;
    else lo = mid + 1;
  }
  const first = lo;
  // The last row whose top is above the bottom of the viewport.
  let lo2 = first;
  let hi2 = count - 1;
  while (lo2 < hi2) {
    const mid = (lo2 + hi2 + 1) >> 1;
    if (starts[mid] < bottom) lo2 = mid;
    else hi2 = mid - 1;
  }
  const last = lo2;
  return {
    start: Math.max(0, first - overscan),
    end: Math.min(count, last + 1 + overscan),
  };
}

/** The row at a scroll position. Used to put a note back where it was when the list is restored. */
export function rowAt(starts: number[], y: number): number {
  const count = Math.max(0, starts.length - 1);
  if (count === 0) return 0;
  let lo = 0;
  let hi = count - 1;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (starts[mid + 1] <= y) lo = mid + 1;
    else hi = mid;
  }
  return lo;
}

/** The scroll position that puts row `index` fully in view, given where the viewport is now.
 *
 *  It does as little as it can: a row already on screen does not move the list, because a selection that
 *  jumps the list under the pointer is worse than one that is simply visible. A row above the viewport goes
 *  to the top, a row below it goes to the bottom. */
export function scrollToShow(starts: number[], index: number, scrollTop: number, viewport: number): number {
  const count = Math.max(0, starts.length - 1);
  if (count === 0) return 0;
  const i = Math.min(Math.max(0, index), count - 1);
  const top = starts[i];
  const bottom = starts[i + 1];
  if (top < scrollTop) return top;
  if (bottom > scrollTop + viewport) return Math.max(0, bottom - viewport);
  return scrollTop;
}
