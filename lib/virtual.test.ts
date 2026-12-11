/** The window over a list, as arithmetic.
 *
 *  The component that draws it is in components/VirtualList.tsx; what is tested here is the part that
 *  decides which rows exist on screen, because that is where a list goes wrong in ways a screenshot cannot
 *  show: a row that never appears at the bottom, a scrollbar that lies about the length of the notebook, a
 *  selection that scrolls the list under the pointer, or a jump that lands one row off.
 */
import { describe, expect, it } from "vitest";
import { rowAt, rowStarts, scrollToShow, visibleRange } from "./virtual";

const even = (count: number, height = 50) => rowStarts({ count, heightAt: () => height });

describe("rowStarts", () => {
  it("is the top of every row, and the height of the list at the end", () => {
    expect(even(3)).toEqual([0, 50, 100, 150]);
  });

  it("handles rows of different heights, which is what the sidebar is", () => {
    const heights = [40, 50, 50, 50, 20];
    const starts = rowStarts({ count: heights.length, heightAt: (i) => heights[i] });
    expect(starts).toEqual([0, 40, 90, 140, 190, 210]);
  });

  it("is empty for an empty list, not NaN", () => {
    expect(even(0)).toEqual([0]);
  });
});

describe("visibleRange", () => {
  it("draws the rows a viewport covers, and no more than the overscan around them", () => {
    // 600px of viewport over 50px rows is 12 rows; with no overscan that is exactly 0..12.
    expect(visibleRange(even(2000), 0, 600, 0)).toEqual({ start: 0, end: 12 });
  });

  it("keeps the window the size of the screen in the middle of a huge list, not the size of the list", () => {
    const { start, end } = visibleRange(even(2000), 25_000, 600, 4);
    // Row 500 starts at 25,000.
    expect(start).toBe(496);
    expect(end).toBe(516);
    expect(end - start).toBe(20);
  });

  it("starts at the first row that is still on screen, not the one above it", () => {
    // Scrolled 20px into row 3 (top 150): rows 3.. are visible, row 2 is gone.
    expect(visibleRange(even(100), 170, 100, 0).start).toBe(3);
    // Exactly on a boundary, that row is the first one.
    expect(visibleRange(even(100), 150, 100, 0).start).toBe(3);
  });

  it("never runs past the end of the list, and never goes negative", () => {
    const last = visibleRange(even(100), 10_000, 600, 10);
    expect(last.end).toBe(100);
    // Scrolled past the end, the only row that can be on screen is the last one, and the overscan reaches
    // back from it rather than off the end of the list.
    expect(last.start).toBe(89);
    const top = visibleRange(even(100), -50, 600, 10);
    expect(top.start).toBe(0);
  });

  it("has nothing to draw for an empty list", () => {
    expect(visibleRange(even(0), 0, 600)).toEqual({ start: 0, end: 0 });
  });
});

describe("rowAt", () => {
  it("finds the row under a scroll position", () => {
    const starts = even(100);
    expect(rowAt(starts, 0)).toBe(0);
    expect(rowAt(starts, 49)).toBe(0);
    expect(rowAt(starts, 50)).toBe(1);
    expect(rowAt(starts, 50 * 42 + 1)).toBe(42);
  });
});

describe("scrollToShow", () => {
  const starts = even(1000);

  it("does not move a list whose row is already on screen", () => {
    // Row 10 is at 500..550, the viewport is 0..600: it is visible, so nothing moves.
    expect(scrollToShow(starts, 10, 0, 600)).toBe(0);
  });

  it("puts a row above the viewport at the top of it", () => {
    expect(scrollToShow(starts, 10, 2000, 600)).toBe(500);
  });

  it("puts a row below the viewport at the bottom of it, so the row it came from stays visible", () => {
    // Row 20 is at 1000..1050; a 600px viewport scrolled to 450 ends at 1050, so row 20 is the last one.
    expect(scrollToShow(starts, 20, 450, 600)).toBe(450);
    expect(scrollToShow(starts, 40, 0, 600)).toBe(2050 - 600);
  });

  it("clamps to the list instead of scrolling past it", () => {
    expect(scrollToShow(starts, 0, 500, 600)).toBe(0);
    expect(scrollToShow(starts, 9999, 0, 600)).toBe(50_000 - 600);
  });
});
