# ADR-0029: Motion is a CSS layer with two JavaScript decisions, and no library

- Status: accepted, 2026-12-10.
- Date: 2026-12-10
- Relates to: `app/globals.css` (the motion layer), `components/motion.ts`, the surfaces that use it (the palette, the confirmation, the note menu, the space menu, the colour picker, the assist sheet, the bookmark dialog, the properties panel, the find bar, the tab panes, the editor), `lib/motion-ui.test.ts`, `e2e/motion.spec.ts`, ADR-0020 (the size metrics).
- Does not change: the layout of any surface, the CSP, the command layer, or what any control does.

## Context

Every surface in the app appeared and disappeared in the same frame. The palette, the sheets, the tab
panes, the confirmation dialogs and the note switch were drawn and gone, which reads as abrupt rather
than as fast: the eye gets no signal about where a surface came from or where it went.

Four requirements decided the shape of the change, and they pull against each other:

1. **Under 200ms for anything a person triggers.** The existing tokens were 100ms / 200ms / 300ms. The
   overlay token alone broke the budget.
2. **No motion on the first paint.** The app draws a start screen while it reads the device, then the
   real screen. A fade on that second screen is motion the person did not ask for, on every load.
3. **`prefers-reduced-motion` respected**, and nothing that delays an interaction or moves text under
   the pointer.
4. **The smallest thing that does the job**, in a static export under a strict CSP: `style-src 'self'`
   with a hash for CodeMirror's stylesheet and no `'unsafe-inline'`; only `style-src-attr` is open, so
   inline `style` attributes are allowed but `<style>` elements are not.

## Options considered

1. **Motion (framer-motion) or React Spring.** Rejected. Both are 30-60 KB gzip in the initial chunk,
   both animate by writing inline styles every frame, and neither does anything here that a
   `transition` on opacity and transform does not. The app's own rule (CONTRIBUTING, rule 5) asks a new
   dependency to justify its size; this one would have been the largest single line in the bundle for
   four durations and one curve.
2. **The View Transitions API.** Rejected for now. It would animate between two DOM states for free,
   but it is not in Safari before 18, it cannot be cancelled or interrupted the way a transition can,
   and it takes over the whole document for the duration, which is the opposite of "nothing that delays
   an interaction".
3. **CSS transitions everywhere.** Rejected on its own. A transition needs the element to be in the
   document with its starting value before it moves, which means a component that mounts closed and
   flips a frame later, and it never runs on the way out because React unmounts first. It is the right
   mechanism for the two surfaces that are dismissed as well as opened, and the wrong one for the
   twelve that only arrive.
4. **CSS animations everywhere.** Rejected on its own for the mirror-image reason: an animation runs on
   mount with no JavaScript, but nothing runs on unmount, so a dismissed surface still pops.
5. **CSS animations for arrivals, transitions plus a held unmount for the two surfaces that leave.**
   Chosen. No library, no per-frame JavaScript, and the one thing CSS cannot express (how long an
   unmounting element must stay) is twelve lines of TypeScript.

## Decision

### The layer

`app/globals.css` carries every rule, under one gate: `html[data-motion="on"]`. Four primitives:

- `motion-in` - an animation, opacity only, `--motion-standard`. For anything that only has to arrive:
  a tab pane, the editor on a note switch, a panel, the find bar. Opacity and not transform on purpose:
  a transform would make the element a containing block for the fixed-position children it holds (the
  editor holds the writing island and the note menu), and a size change would move text out from under
  the pointer.
- `motion-rise` - the same, plus 10px of travel, for a bottom sheet arriving from the edge it is
  anchored to.
- `motion-pop` - 3% of scale and a fade in `--motion-micro`, for menus and small dialogs.
- `motion-scrim` and `motion-dialog` - transitions, for the two surfaces that are dismissed as well as
  opened: the palette and the app's confirmation.

Durations are retuned under the budget: `--motion-micro` 90ms, `--motion-standard` 140ms,
`--motion-overlay` 180ms, one curve. The 300ms overlay token is gone.

### The two JavaScript decisions

`components/motion.ts` owns what CSS cannot.

**When motion may start.** `useMotionReady(ready)` sets the gate two frames after the app's own
readiness, not after its mount, because the screen a person lands on is mounted when the read finishes.
Two frames and not one: the first callback can run before the paint. A surface that may already be on
screen at that moment (the sidebar pane) does not carry its entrance class in the markup; it asks
`useEnter()` at its own mount, which answers "was I mounted after the first real paint?". That is why
the list never fades in on load while the pane a tab switch brings in does.

**How long a closing surface stays.** `useSurface(onClose)` flips the surface to its leaving state,
marks it `motion-leaving` (so it takes no pointer for the last 180ms), and calls `onClose` - which is
what unmounts it - when the exit has played. A second dismissal during those milliseconds is ignored.

### Where the exit is allowed

A surface that is dismissed by itself (Escape, a click on the scrim) gets the exit. A surface whose
dismissal is the first half of an action does not: a menu row being chosen, a bookmark being added, a
palette row being run all close at once, because the action behind them must not wait for a fade. The
palette is the case that taught this: with a deferred close, a Cmd+K pressed 100ms after running a row
toggled a palette that was still leaving, and the second command was swallowed. `lib/palette-ui.test.ts`
now holds both halves of that rule.

### The reduced-motion preference

The existing `@media (prefers-reduced-motion: reduce)` block already collapses every duration and
animation in the app; the motion layer inherits it and adds nothing. `useSurface` also reads the
preference at the moment of the dismissal, so no surface is held on screen for an exit that will not
play. No component branches on the preference: one stylesheet rule and one read.

## Consequences

- **The stylesheet grew by 271 B gzip** (raw +1,726 B) and the app's JavaScript by **3,692 B gzip**
  (raw +11,945 B), measured with `node scripts/metrics.mjs` against the previous baseline, which was
  then updated. No new dependency, no new chunk, nothing added to the initial load's bytes beyond the
  layer itself.
- **Nothing moves a target.** No list row, no text inside a surface, and no control's position is
  animated: the arrivals are opacity and a 3% scale on surfaces the pointer is not aimed at, and the
  only transform that travels is a sheet's 10px.
- **A dismissed palette stays in the document for 180ms.** It takes no pointer and its `data-state` is
  `closed`, so a second Escape or a click outside lands on the page behind rather than on it. Under the
  reduced-motion preference it is unmounted immediately.
- **The first screen is never animated**, including on a reload, because the gate is set after the
  app's readiness rather than at mount.
- **Not done, deliberately**: a shared-element transition between a row and the note it opens (it needs
  the View Transitions API, option 2), animated reordering when the sort order changes (it moves text
  under the pointer), and any motion on the graph's idle drift, which already has its own animation.
