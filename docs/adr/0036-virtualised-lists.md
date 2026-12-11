# ADR-0036: The lists draw a window, not the notebook

Date: 2026-12-11

> Renumbered from 0030 on 2026-12-11: the sync contract (ADR-0030) landed first and references to
> `ADR-0030` mean that record. Nothing referred to this one by number, so the number moved instead
> of the references.

## Status

Accepted.

## Context

Every surface that lists notes drew one element per note: the sidebar tree, the search
results pane, the tag-filtered list, and the palette's note rows. At the size a notebook
reaches that is the wrong shape. `NOTE_LIMIT` is 5000, and the owner has imported a real
Obsidian vault, so hundreds of notes is the ordinary case rather than a stress test.

The cost was measurable before anything was changed, on the built export at 2000 notes:

| | before |
| --- | --- |
| open the app to a drawn list | 1767 ms |
| sidebar DOM | 10,106 elements, 2000 note rows |
| one scroll step in the list | 12.5-15.4 ms |
| one keystroke in the search box | 18.7 ms first, then 6.3-11.2 ms |

The keystroke number looks acceptable only because search stopped at 50 results. That cap
was a rendering limit wearing a search limit's clothes: the pane drew a row per result, so
fifty was as many as it could afford, and there was no way to reach the fifty-first. Lifting
the cap without changing how the list is drawn would have made every keystroke pay for two
thousand result rows.

## Decision

Draw a window over a flat model, in `components/VirtualList.tsx`, with the arithmetic in
`lib/virtual.ts`. No library: a window over rows of a few known kinds is about a hundred
lines, and the repository is a static export with a strict CSP, so a dependency would have
to earn its weight against a hundred lines it cannot beat.

What the window keeps, because a fast list that loses any of it is worse than a slow one:

- **An honest scrollbar.** The scrolling box carries the height of every row, so the thumb is
  the size of the notebook and dragging it anywhere lands where it looks like it should.
- **The model's order in the DOM.** Rows are placed by index at their own offset, and each row
  carries `aria-setsize`/`aria-posinset`, so a screen reader still says "12 of 2000" when only
  twenty rows exist on the page. The palette's rows are options of a combobox, so the window
  also supports groups (`role="group"` with the heading as its name) and option rows, which is
  what `aria-activedescendant` needs to mean anything.
- **A keyboard that reaches every row.** Arrow keys, Home, End and Page Up/Down walk the model,
  not the window: the next row is scrolled in and then focused. Without that a virtualised list
  has as many tab stops as it has rows on screen, and the thousandth note cannot be reached at
  all.
- **Reachability.** `activeIndex` and `revealToken` bring a row that is not drawn into view (the
  open note, a note opened from the palette or a link, find-in-list), and a row that is already
  visible does not move the list.
- **Measured heights.** The rows here are not one size: a folder header, a note with a preview
  and a note with three tags are three heights. Drawn rows report their height in one pass after
  the frame that drew them; the estimate stands for rows nobody has drawn yet.

The 50-row cap is gone from the results pane, the palette's note limit is gone, and the results
pane says how many notes matched so "these are all of them" can be told from "this is a page".

## Consequences

After, measured the same way on the same build:

| | before | after |
| --- | --- | --- |
| open the app to a drawn list | 1767 ms | 455 ms |
| sidebar DOM | 10,106 elements / 2000 rows | 134 elements / 9 rows |
| one scroll step in the list | 12.5-15.4 ms | 3.2-18.8 ms |
| one keystroke, query matching every note | 6.3-18.7 ms, 50 results | 6.0-16.8 ms, 2000 results reachable |

What still degrades at 2000 notes, in plain terms:

- **The palette still ranks every note on every keystroke.** It draws a window now, but the
  ranking pass is a scan of the notebook. It is the same scan the search box does (under a
  millisecond at 2000 notes), so this is not the cost that shows, but it is linear.
- **A note's own editor is unchanged.** Opening a very large note is still the slow path it
  was; this change is about lists.
- **Rows that have never been drawn are estimated.** A fast drag to the bottom shows the right
  rows, but the scrollbar's thumb can be a few pixels off for one frame before the drawn rows
  report their real heights.
- **Search still runs on every keystroke with no debounce.** That is deliberate (speed is a
  product requirement) and it is why the pane had to become a window.
- **The favourites and bookmarks panes are not virtualised.** They list what a person marked,
  which is small by nature, and they were left alone rather than changed without a reason.
