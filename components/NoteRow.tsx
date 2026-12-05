"use client";
import { memo, useRef, useState } from "react";

/** One row in the notes list.
 *
 *  It lives here, at module scope, for two reasons that are both about the keystroke path.
 *
 *  The first is identity: this used to be a component declared inside App's render, which means a new
 *  function identity on every render, so React saw a different component type every keystroke and
 *  unmounted and rebuilt every row's DOM instead of updating it. At 2000 notes that is 2000 buttons
 *  torn down and recreated per character.
 *
 *  The second is what it takes to skip a row: only primitives, so a body edit in one note leaves every
 *  other row's props identical and the row can be skipped instead of re-rendered.
 */
export type NoteRowProps = {
  id: string;
  title: string;
  selected: boolean;
  onOpen: (id: string) => void;
  /** Opens the row's menu. The row is the anchor and the element focus returns to. */
  onMenu?: (id: string, trigger: HTMLElement) => void;
  /** True while this row's menu is open, so the row keeps the acknowledgement fill behind it. */
  menuOpen?: boolean;
  /** Test instrumentation. The memo is the thing under test and a render count is how a test sees it;
   *  it is optional and costs nothing when absent. */
  onRender?: (id: string) => void;
};

/** How long a touch has to stay down before it counts as a long press, and when the row acknowledges it.
 *  The two are different on purpose: the fill says "keep holding" at 150ms, the menu arrives at 500ms. */
const LONG_PRESS_MS = 500;
const ACK_MS = 150;
/** A finger that has moved this far is scrolling the list, not pressing the row. */
const SLOP_PX = 8;

export const NoteRow = memo(function NoteRow({ id, title, selected, onOpen, onMenu, menuOpen, onRender }: NoteRowProps) {
  onRender?.(id);
  const [pressing, setPressing] = useState(false);
  const timer = useRef<number | null>(null);
  const ack = useRef<number | null>(null);
  const origin = useRef<{ x: number; y: number } | null>(null);
  // A long press ends with a pointerup, and a pointerup over a button is a click. Without this the menu
  // would open and the note would open behind it.
  const pressed = useRef(false);

  const cancel = () => {
    if (timer.current !== null) { clearTimeout(timer.current); timer.current = null; }
    if (ack.current !== null) { clearTimeout(ack.current); ack.current = null; }
    origin.current = null;
    setPressing(false);
  };

  return (
    <button
      onClick={() => { if (pressed.current) { pressed.current = false; return; } onOpen(id); }}
      onContextMenu={(e) => {
        if (!onMenu) return;
        e.preventDefault();
        onMenu(id, e.currentTarget);
      }}
      onPointerDown={(e) => {
        if (!onMenu || (e.pointerType !== "touch" && e.pointerType !== "pen")) return;
        // A new press starts clean. The menu opens under the finger, so the lift lands on the menu and not on
        // this row: no click ever reaches the handler that would clear the flag, and without this the next
        // plain tap on the row would be swallowed as "the end of a long press".
        pressed.current = false;
        origin.current = { x: e.clientX, y: e.clientY };
        const el = e.currentTarget;
        ack.current = window.setTimeout(() => { ack.current = null; setPressing(true); }, ACK_MS);
        timer.current = window.setTimeout(() => {
          timer.current = null;
          if (ack.current !== null) { clearTimeout(ack.current); ack.current = null; }
          pressed.current = true;
          // Haptics where the platform has them. iOS Safari does not, and nothing here depends on it.
          navigator.vibrate?.(10);
          onMenu(id, el);
        }, LONG_PRESS_MS);
      }}
      onPointerMove={(e) => {
        const o = origin.current;
        if (o && Math.hypot(e.clientX - o.x, e.clientY - o.y) > SLOP_PX) cancel();
      }}
      onPointerUp={cancel}
      onPointerCancel={cancel}
      onPointerLeave={cancel}
      onKeyDown={(e) => {
        // Shift+F10 and the dedicated context-menu key are the two ways a keyboard asks for this menu.
        if (!onMenu || !((e.shiftKey && e.key === "F10") || e.key === "ContextMenu")) return;
        e.preventDefault();
        onMenu(id, e.currentTarget);
      }}
      className={`block w-full select-none truncate rounded-md [-webkit-touch-callout:none] px-3 py-2.5 text-start text-[15px] active:bg-line ${selected ? "bg-line text-accent" : ""} ${menuOpen || pressing ? "note-row-pressing" : ""}`}
      dir="auto"
    >
      {title}
    </button>
  );
});
