"use client";
import { useCallback, useEffect, useRef, useState } from "react";

/** The app's motion, in one place.
 *
 *  The CSS in app/globals.css is the motion; this file only answers the two questions CSS cannot.
 *
 *  The first is *when* motion may start. `useMotionReady` sets `data-motion="on"` on <html> two frames
 *  after the app mounts, and every rule in the motion layer is written under that attribute. The app's
 *  first paint therefore happens with no motion rules matching at all: nothing fades in on load, and the
 *  sidebar the person is looking at was simply there. Anything mounted after that frame - a palette, a
 *  sheet, a note - is under the gate and animates.
 *
 *  The second is *how long* a closing surface stays mounted. React unmounts on the same tick the state
 *  changes, so an exit transition never gets to run. `useDismiss` holds the surface for exactly the
 *  duration the stylesheet uses, then lets the caller unmount it. The numbers are the tokens in
 *  app/globals.css: a change in one place is a change in both.
 */

/** The three durations from app/globals.css, in milliseconds. */
export const MOTION = { micro: 90, standard: 140, overlay: 180 } as const;

/** Whether the device asks for less motion. Read at the moment it matters rather than cached: a person can
 *  turn the setting on while the app is open, and the next surface they open should honour it. */
export function prefersReducedMotion(): boolean {
  return typeof window !== "undefined"
    && typeof window.matchMedia === "function"
    && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
}

/** Whether the app has painted its first frame yet. Module scope rather than context because the only
 *  question asked of it is "was this element mounted before the first paint?", which is answered once, at
 *  that element's mount, and never changes afterwards. */
let armed = false;

/** Turns the motion layer on, one frame after the first paint.
 *
 *  `enabled` is the app's own readiness, not a constant: this app draws a start screen while it reads the
 *  device, and the screen a person actually lands on - the list, the empty note pane - is mounted when
 *  that read finishes. Arming on mount would therefore arm before the first real screen existed and fade
 *  the list in on every start, which is the one thing this is for. So motion arms after readiness, two
 *  frames later: the first callback runs before the paint in some engines and the second is unambiguously
 *  after it. Nothing is undone on unmount: a page that has painted once has painted. */
export function useMotionReady(enabled = true): void {
  useEffect(() => {
    if (!enabled) return;
    let second = 0;
    const first = requestAnimationFrame(() => {
      second = requestAnimationFrame(() => {
        armed = true;
        document.documentElement.dataset.motion = "on";
      });
    });
    return () => { cancelAnimationFrame(first); cancelAnimationFrame(second); };
  }, [enabled]);
}

/** The entrance class for a surface that may already be on screen when the app starts.
 *
 *  A class in the markup is not enough for such a surface: the motion layer is switched on by an
 *  attribute on <html>, and an element that was already in the document when that attribute arrived
 *  would start its animation late - the sidebar would fade in a frame after the app appeared, which is
 *  exactly the first-paint motion this is meant to avoid. So the decision is taken at the element's own
 *  mount: an element mounted before the first paint gets no class and therefore no animation, and one
 *  mounted after it (a tab switch, a note, a panel) does. */
export function useEnter(): string {
  const [born] = useState(armed);
  return born ? "motion-in" : "";
}

/** The state of a surface that opens when it mounts and leaves when it is dismissed.
 *
 *  `state` is what goes on the element's `data-state`, and it is "closed" for the first frame on purpose:
 *  a CSS transition needs a starting value in the document before the value it ends on, so mounting
 *  already-open would paint the finished surface with nothing to animate. One frame later it is "open"
 *  and the transition runs.
 *
 *  `close` is what a surface calls instead of `onClose`: it flips the state back to "closed", marks the
 *  surface as leaving, and calls `onClose` after the exit duration, which is what unmounts it. A second
 *  call during those milliseconds is ignored, so an Escape followed by a click outside cannot close the
 *  same surface twice. Under the reduced-motion preference the wait is zero: the stylesheet has already
 *  collapsed the transition, and holding the element on screen would be a delay with nothing to show for
 *  it.
 */
export function useSurface(onClose: () => void, ms: number = MOTION.overlay): { state: "open" | "closed"; closing: boolean; close: () => void } {
  const [entered, setEntered] = useState(false);
  const [closing, setClosing] = useState(false);
  const leaving = useRef(false);
  const timer = useRef<number | null>(null);

  useEffect(() => {
    const frame = requestAnimationFrame(() => setEntered(true));
    return () => cancelAnimationFrame(frame);
  }, []);
  useEffect(() => () => { if (timer.current !== null) window.clearTimeout(timer.current); }, []);

  const close = useCallback(() => {
    if (leaving.current) return;
    if (prefersReducedMotion()) { onClose(); return; }
    leaving.current = true;
    setClosing(true);
    timer.current = window.setTimeout(onClose, ms);
  }, [onClose, ms]);

  return { state: entered && !closing ? "open" : "closed", closing, close };
}
