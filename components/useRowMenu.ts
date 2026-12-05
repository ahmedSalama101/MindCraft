"use client";
import { useRef, useState, type KeyboardEvent, type MouseEvent, type PointerEvent } from "react";

/** How a row's menu was asked for. A touch is the only one whose lifting finger can land on the menu. */
export type MenuVia = "touch" | "mouse" | "keyboard";
export type OpenMenu = (id: string, trigger: HTMLElement, via: MenuVia) => void;

/** How long a touch has to stay down before the row opens its menu itself, and when it acknowledges the hold.
 *  The two are different on purpose: the fill says "keep holding" at 150ms, the menu arrives at 500ms. */
export const LONG_PRESS_MS = 500;
export const ACK_MS = 150;
/** A finger that has moved this far is scrolling the list, not pressing the row. Fingers drift while they hold,
 *  so a touch gets more room than the 8px a mouse would. */
export const TOUCH_SLOP_PX = 12;

/**
 * The long press, shared by every row that offers the note menu.
 *
 * Browsers disagree about what a long press is, so there are two ways in and the first to arrive wins:
 *  - the browser's own `contextmenu` event. Android Chrome sends it at its long-press delay (500ms by
 *    default, longer if the person raised "touch and hold delay"), desktop sends it on right click. It is
 *    the primary signal, and it is always cancelled on touch so the browser's own menu or text selection
 *    never appears on top of ours.
 *  - a pointer timer, for browsers that send no such event on a hold (iOS Safari).
 * Whichever opens the menu marks the press as opened, so the other does nothing, and nothing that arrives
 * after that (the pointercancel Chrome may send, the pointerleave after the lift) can undo it.
 */
export function useRowMenu(id: string, onMenu: OpenMenu | undefined) {
  const [pressing, setPressing] = useState(false);
  const timer = useRef<number | null>(null);
  const ack = useRef<number | null>(null);
  const origin = useRef<{ x: number; y: number } | null>(null);
  /** This press has already opened the menu. */
  const opened = useRef(false);
  /** The last pointer to touch the row, so a `contextmenu` event (which carries no pointer type) can say how
   *  it was asked for. */
  const lastType = useRef<MenuVia>("mouse");
  // A long press ends with a lift, and a lift over a button can become a click. Without this the menu would
  // open and the note would open behind it. It is cleared by the next press, not by the click, because the
  // menu opens under the finger and the click may never reach this row.
  const pressed = useRef(false);

  const stopTimers = () => {
    if (timer.current !== null) { clearTimeout(timer.current); timer.current = null; }
    if (ack.current !== null) { clearTimeout(ack.current); ack.current = null; }
    origin.current = null;
    setPressing(false);
  };

  const open = (el: HTMLElement, via: MenuVia) => {
    if (!onMenu || opened.current) return;
    opened.current = true;
    pressed.current = via === "touch";
    stopTimers();
    // Haptics where the platform has them. iOS Safari does not, and nothing here depends on it.
    if (via === "touch") navigator.vibrate?.(10);
    onMenu(id, el, via);
  };

  const viaOf = (type: string): MenuVia => (type === "touch" || type === "pen" ? "touch" : "mouse");

  return {
    pressing,
    /** True once for the click that ends a long press, so the note does not open behind its own menu. */
    swallowClick: () => {
      if (!pressed.current) return false;
      pressed.current = false;
      return true;
    },
    handlers: {
      onContextMenu: (e: MouseEvent<HTMLElement>) => {
        if (!onMenu) return;
        e.preventDefault();
        open(e.currentTarget, lastType.current);
      },
      onPointerDown: (e: PointerEvent<HTMLElement>) => {
        // A new press starts clean.
        opened.current = false;
        pressed.current = false;
        lastType.current = viaOf(e.pointerType);
        if (!onMenu || lastType.current !== "touch") return;
        origin.current = { x: e.clientX, y: e.clientY };
        const el = e.currentTarget;
        ack.current = window.setTimeout(() => { ack.current = null; setPressing(true); }, ACK_MS);
        timer.current = window.setTimeout(() => { timer.current = null; open(el, "touch"); }, LONG_PRESS_MS);
      },
      onPointerMove: (e: PointerEvent<HTMLElement>) => {
        const o = origin.current;
        if (o && !opened.current && Math.hypot(e.clientX - o.x, e.clientY - o.y) > TOUCH_SLOP_PX) stopTimers();
      },
      // Once the menu is open there is nothing left to cancel, and Chrome may send a pointercancel right
      // after its contextmenu: that must not be read as a scroll.
      onPointerUp: () => { if (!opened.current) stopTimers(); },
      onPointerCancel: () => { if (!opened.current) stopTimers(); },
      onPointerLeave: () => { if (!opened.current) stopTimers(); },
      onKeyDown: (e: KeyboardEvent<HTMLElement>) => {
        // Shift+F10 and the dedicated context-menu key are the two ways a keyboard asks for this menu.
        if (!onMenu || !((e.shiftKey && e.key === "F10") || e.key === "ContextMenu")) return;
        e.preventDefault();
        opened.current = false;
        open(e.currentTarget, "keyboard");
      },
    },
  };
}
