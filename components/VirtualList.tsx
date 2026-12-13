"use client";
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { rowStarts, scrollToShow, visibleRange } from "@/lib/virtual";

/** A list that draws the rows a person can see.
 *
 *  Every surface that lists notes used to draw all of them: the sidebar, the results pane, the palette. At
 *  the size a notebook reaches (his imported vault is already in the hundreds, and `NOTE_LIMIT` is 5000)
 *  that is thousands of elements built on every keystroke and every scroll, which is why search cost more
 *  the more notes there were even though the matcher itself is under a millisecond.
 *
 *  The contract this component keeps, because a list that loses any of it is worse than a slow one:
 *
 *  - The scrollbar is honest. The box has the height of every row, so the thumb is the size of the whole
 *    notebook and dragging it anywhere lands where it looks like it should.
 *  - Order is the model's order. Rows are placed by index at their own offset, so the DOM order a screen
 *    reader walks is the list's order, and each row carries `aria-setsize`/`aria-posinset` so it can say
 *    "12 of 2000" even though only twenty are on the page.
 *  - Anything that has to be reached can be reached. `activeIndex` and `revealToken` bring a row that is not
 *    drawn into view (find-in-list, a note opened from the palette, the selected row after a reload), and
 *    the keyboard walks the whole list, not just the window: arrow keys, Home, End and Page Up/Down move
 *    from row to row and scroll the next one in before it takes focus.
 *  - Heights are measured, not assumed. Rows here are not one size: a folder header, a note with a preview
 *    and a note with three tags are three heights. A drawn row reports its own height, and the estimate for
 *    rows nobody has drawn yet is replaced the first time each is drawn.
 */
export type VirtualListProps = {
  /** The number of rows in the model. */
  count: number;
  /** The height to assume for a row that has never been drawn. */
  estimate: (index: number) => number;
  /** Draws one row. The caller owns the markup; this component owns where it goes. */
  renderRow: (index: number) => React.ReactNode;
  /** The row that has to be on screen: the selected note, or the note a search landed on. */
  activeIndex?: number;
  /** A row the caller wants brought into view once, even if it is the same as `activeIndex` (find-in-list
   *  asking for the row it is already on). Changing this value asks again. */
  revealToken?: number;
  /** Extra rows drawn above and below the viewport, so a fast scroll does not show an empty strip. */
  overscan?: number;
  className?: string;
  /** Space below the last row, for a list that used to have padding at the end of its scroll box. */
  padBottom?: number;
  /** The height to use before the box has been measured (a phone is not a desktop). */
  fallbackViewport?: number;
  /** Passed to the scrolling box, for tests and for a caller that needs the element. */
  id?: string;
  label?: string;
  /** The step Page Up and Page Down take, when the caller knows better than the row height does. */
  pageStep?: number;
  /** A run of rows that belongs together, for a list whose rows are grouped (the palette's commands and its
   *  notes are two groups of one listbox). Only the part of a group that is inside the window is drawn, and
   *  the group is still announced as one group, which is what a screen reader needs to say "Commands" before
   *  the commands. */
  groups?: { start: number; end: number; id: string; labelId?: string }[];
  /** What one row is to the box: an item of a list, or an option of a combobox. */
  rowRole?: "listitem" | "option";
  /** Extra attributes for one row's element: the id a combobox points at with `aria-activedescendant`, and
   *  whether that option is the highlighted one. They belong on the row element itself, which is the element
   *  the window creates, so the caller hands them over rather than repeating the row inside. */
  rowAttributes?: (index: number) => Record<string, unknown>;
  /** The role the scrolling box carries. A list of notes is a list; the palette's rows are options of a
   *  combobox, and its box has to say so for `aria-activedescendant` to mean anything. */
  role?: "list" | "listbox";
  /** Extra style for the box, for a surface that is bounded by something other than the page (the palette
   *  is a dialog that may not grow past 55% of the screen). */
  style?: React.CSSProperties;
};

const DEFAULT_ESTIMATE = 56;
const EMPTY_HEIGHTS: Record<number, number> = {};

export function VirtualList({ count, estimate, renderRow, activeIndex, revealToken, overscan = 4, className, padBottom = 0, fallbackViewport = 600, id, label, pageStep, role = "list", style, groups, rowRole = "listitem", rowAttributes }: VirtualListProps) {
  const box = useRef<HTMLDivElement>(null);
  const [scrollTop, setScrollTop] = useState(0);
  const [viewport, setViewport] = useState(fallbackViewport);
  /** Measured heights, by row index. A row that has been drawn once keeps its height until the count
   *  changes, which is what keeps the scrollbar from twitching as rows come and go. State rather than a
   *  ref because the window is computed from it during render, and a ref read during render is exactly the
   *  thing React cannot see change. */
  const [measuredFor, setMeasuredFor] = useState<{ count: number; heights: Record<number, number> }>({ count, heights: {} });
  const frame = useRef<number | null>(null);
  /** The row the keyboard asked for. Focus happens after the frame that draws it, because a row that is not
   *  on the page yet cannot take focus. A ref: nothing on screen depends on it. */
  const pendingFocus = useRef<number | null>(null);

  // A height measured for one list must not be used for another: the same index in the sidebar and in the
  // results pane is two different rows. Keeping the count beside the measurements is what retires them when
  // the list changes, without an effect that would re-render the window once more for the same fact.
  const measured = measuredFor.count === count ? measuredFor.heights : EMPTY_HEIGHTS;

  const heights = useMemo(
    () => ({ count, heightAt: (i: number) => measured[i] ?? estimate(i) ?? DEFAULT_ESTIMATE }),
    [count, estimate, measured],
  );
  const starts = useMemo(() => rowStarts(heights), [heights]);

  useLayoutEffect(() => {
    const el = box.current;
    if (!el) return;
    const read = () => setViewport(el.clientHeight || fallbackViewport);
    read();
    // A browser without ResizeObserver still gets a working list: the box is measured once, and the window
    // follows the scroll from there. Without this guard the whole app fails to render where it is missing,
    // which is a worse trade than a window that does not notice a resize.
    if (typeof ResizeObserver !== "function") return;
    const observer = new ResizeObserver(read);
    observer.observe(el);
    return () => observer.disconnect();
  }, [fallbackViewport]);

  const onScroll = useCallback(() => {
    if (frame.current !== null) return;
    frame.current = requestAnimationFrame(() => {
      frame.current = null;
      setScrollTop(box.current?.scrollTop ?? 0);
    });
  }, []);
  useEffect(() => () => { if (frame.current !== null) cancelAnimationFrame(frame.current); }, []);

  const { start, end } = visibleRange(starts, scrollTop, viewport, overscan);

  /** Bring a row into view. The same rule the selected row follows: do nothing if it is already visible. */
  const reveal = useCallback((index: number) => {
    const el = box.current;
    if (!el) return;
    const next = scrollToShow(starts, index, el.scrollTop, el.clientHeight || viewport);
    if (next !== el.scrollTop) {
      el.scrollTop = next;
      setScrollTop(next);
    }
  }, [starts, viewport]);

  // The active row is kept on screen whenever it changes, and again when the caller asks for the row it is
  // already on (find-in-list landing on the note it started from).
  useEffect(() => {
    if (activeIndex === undefined) return;
    reveal(activeIndex);
  }, [activeIndex, revealToken, reveal]);

  /** Focus lands on the row the keyboard asked for, on the frame after the one that draws it. */
  const focusPending = useCallback(() => {
    const index = pendingFocus.current;
    if (index === null) return;
    pendingFocus.current = null;
    const el = box.current?.querySelector<HTMLElement>(`[data-row="${index}"]`);
    const target = el?.querySelector<HTMLElement>("button, a") ?? el;
    target?.focus();
  }, []);

  /** The drawn rows report their heights, in one pass after the frame that drew them.
   *
   *  One pass rather than a ref per row: a ref callback is a new function on every render, so React would
   *  detach and re-attach every row on every keystroke and every scroll frame, and each of those would ask
   *  for a measurement. Only a change of more than a pixel is recorded, because sub-pixel jitter would
   *  re-render the window on every frame of a scroll for nothing. */
  useLayoutEffect(() => {
    const el = box.current;
    if (!el) return;
    const nodes = el.querySelectorAll<HTMLElement>("[data-row]");
    if (!nodes.length) return;
    setMeasuredFor((prev) => {
      const known = prev.count === count ? prev.heights : EMPTY_HEIGHTS;
      let next: Record<number, number> | null = null;
      nodes.forEach((node) => {
        const index = Number(node.getAttribute("data-row"));
        const height = node.getBoundingClientRect().height;
        if (!Number.isFinite(index) || height <= 0) return;
        const was = (next ?? known)[index];
        if (was !== undefined && Math.abs(was - height) < 1) return;
        next = { ...(next ?? known), [index]: height };
      });
      return next ? { count, heights: next } : prev;
    });
    // The window and the offsets are what change which rows exist and where they sit; a render that changes
    // neither cannot change a height.
  }, [count, start, end, starts]);

  /** The keyboard walks the list, not the window. Without this, a virtualised list has as many tab stops as
   *  it has rows on screen and the thousandth note cannot be reached from the keyboard at all. */
  const onKeyDown = (e: React.KeyboardEvent) => {
    const row = (e.target as HTMLElement).closest?.("[data-row]");
    if (!row) return;
    const i = Number(row.getAttribute("data-row"));
    if (!Number.isFinite(i)) return;
    const step = pageStep ?? Math.max(1, Math.floor(viewport / (estimate(i) || DEFAULT_ESTIMATE)));
    let next = i;
    switch (e.key) {
      case "ArrowDown": next = i + 1; break;
      case "ArrowUp": next = i - 1; break;
      case "Home": next = 0; break;
      case "End": next = count - 1; break;
      case "PageDown": next = i + step; break;
      case "PageUp": next = i - step; break;
      default: return;
    }
    // The list owns these keys inside itself, including at its ends, so Home/End do not jump the page.
    e.preventDefault();
    if (next < 0 || next >= count) return;
    reveal(next);
    pendingFocus.current = next;
    requestAnimationFrame(focusPending);
  };

  /** The window, cut into runs: rows that belong to the same group stay inside one group element even when
   *  the group is longer than the window, because what a screen reader walks is the structure and not the
   *  scroll position. */
  const chunks: { group?: { id: string; labelId?: string }; from: number; to: number }[] = [];
  for (let i = start; i < end; i++) {
    const group = groups?.find((g) => i >= g.start && i < g.end);
    const last = chunks[chunks.length - 1];
    if (last && (last.group?.id ?? null) === (group?.id ?? null)) last.to = i + 1;
    else chunks.push({ group: group ? { id: group.id, labelId: group.labelId } : undefined, from: i, to: i + 1 });
  }

  const rows: React.ReactNode[] = chunks.map((chunk) => {
    const inner: React.ReactNode[] = [];
    for (let i = chunk.from; i < chunk.to; i++) {
      inner.push(
        <div
          key={i}
          {...rowAttributes?.(i)}
          role={rowRole}
          aria-setsize={count}
          aria-posinset={i + 1}
          data-row={i}
          style={{ position: "absolute", top: starts[i], insetInlineStart: 0, insetInlineEnd: 0 }}
        >
          {renderRow(i)}
        </div>,
      );
    }
    if (!chunk.group) return <div key={`c${chunk.from}`}>{inner}</div>;
    return (
      <div key={`g${chunk.group.id}`} role="group" aria-labelledby={chunk.group.labelId}>
        {inner}
      </div>
    );
  });

  return (
    <div
      ref={box}
      id={id}
      role={role}
      aria-label={label}
      onScroll={onScroll}
      onKeyDown={onKeyDown}
      className={className}
      style={{ position: "relative", overflowY: "auto", overflowAnchor: "none", ...style }}
    >
      <div style={{ height: (starts[count] ?? 0) + padBottom, position: "relative" }}>
        {rows}
      </div>
    </div>
  );
}
