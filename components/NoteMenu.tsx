"use client";
import { useEffect, useLayoutEffect, useRef, useState } from "react";

/** One row of the note menu. `danger` is the trash action: it is the only row that removes the note. */
export type NoteMenuItem = {
  id: string;
  label: string;
  onSelect: () => void;
  /** Drawn in the destructive colour, and set apart by a rule above it. */
  danger?: boolean;
};

type Props = {
  /** The note the menu acts on. Rendered as the header, isolated with <bdi> because it is user text. */
  title: string;
  items: NoteMenuItem[];
  /** The row that opened the menu. The menu anchors to it and gives focus back to it on close. */
  trigger: HTMLElement | null;
  onClose: () => void;
};

/** Fixed width, 240px, per the design engineer's ruling. */
const WIDTH = 240;
const GAP = 8;
/** Rows are 44px on a coarse pointer and 36px on a fine one. Done in CSS so the media query, not a
 *  resize listener, decides: see `.note-menu-row` in app/globals.css. */

/**
 * The note menu: long press on a row, right click, or Shift+F10 / the context-menu key.
 *
 * It is a real menu, not a list of buttons: `role="menu"` with `role="menuitem"` rows, roving focus with the
 * arrow keys, Home and End, Esc to close, Tab to close and move on, and focus returned to the row that
 * opened it.
 *
 * It anchors to the row, not to the pointer: leading edge (left in LTR, right in RTL), top level with the
 * row, flipped above it when there is no room below. Long press, right click and the keyboard all land in
 * the same place, so the menu never appears somewhere the eye has to hunt for.
 */
export default function NoteMenu({ title, items, trigger, onClose }: Props) {
  const panel = useRef<HTMLDivElement>(null);
  const rows = useRef<(HTMLButtonElement | null)[]>([]);
  const [pos, setPos] = useState<{ left: number; top: number } | null>(null);

  // Measure the panel and the row, then place the menu against both. The panel is invisible until this
  // runs, so a wrong guess is never painted.
  useLayoutEffect(() => {
    const el = panel.current;
    const row = trigger;
    if (!el || !row) return;
    const r = row.getBoundingClientRect();
    const height = el.getBoundingClientRect().height;
    const rtl = getComputedStyle(row).direction === "rtl";
    const preferred = rtl ? r.right - WIDTH : r.left;
    const left = Math.max(GAP, Math.min(preferred, window.innerWidth - WIDTH - GAP));
    const down = r.top + height <= window.innerHeight - GAP;
    const top = down ? r.top : Math.max(GAP, r.top - height);
    setPos({ left, top });
  }, [trigger]);

  // Focus the first row, and give it back to the trigger on the way out: the whole keyboard contract.
  useEffect(() => {
    rows.current[0]?.focus();
    return () => { trigger?.focus(); };
  }, [trigger]);

  useEffect(() => {
    const onPointerDown = (e: PointerEvent) => {
      if (!panel.current?.contains(e.target as Node)) onClose();
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") { e.stopPropagation(); onClose(); return; }
      if (e.key === "Tab") { onClose(); return; }
      if (e.key !== "ArrowDown" && e.key !== "ArrowUp" && e.key !== "Home" && e.key !== "End") return;
      e.preventDefault();
      const enabled = rows.current.map((r, i) => (r && !r.disabled ? i : -1)).filter((i) => i >= 0);
      if (enabled.length === 0) return;
      const at = rows.current.findIndex((r) => r === document.activeElement);
      const where = enabled.indexOf(at);
      const next = e.key === "Home" ? 0
        : e.key === "End" ? enabled.length - 1
          : e.key === "ArrowDown" ? (where + 1) % enabled.length
            : (where - 1 + enabled.length) % enabled.length;
      rows.current[enabled[next]]?.focus();
    };
    document.addEventListener("pointerdown", onPointerDown, true);
    document.addEventListener("keydown", onKey, true);
    return () => {
      document.removeEventListener("pointerdown", onPointerDown, true);
      document.removeEventListener("keydown", onKey, true);
    };
  }, [onClose]);

  return (
    <div
      ref={panel}
      role="menu"
      aria-label="Note actions"
      style={{ left: pos?.left ?? -9999, top: pos?.top ?? -9999, width: WIDTH, maxHeight: "60vh" }}
      className="note-menu fixed z-40 overflow-auto p-1.5"
    >
      <div className="truncate px-3 py-1.5 text-xs text-dim" dir="auto"><bdi>{title}</bdi></div>
      {items.map((it, i) => (
        <div key={it.id}>
          {it.danger && <div role="separator" className="mx-1.5 my-1.5 border-t border-line" />}
          <button
            ref={(el) => { rows.current[i] = el; }}
            role="menuitem"
            type="button"
            tabIndex={-1}
            onClick={() => { onClose(); it.onSelect(); }}
            className={`note-menu-row ${it.danger ? "note-menu-danger" : ""}`}
          >
            {/* The 16px icon slot the ruling asks for, empty on this branch: the brand sprite and the Icon
                component that reads it are on the unmerged component pass, and a menu that depended on
                them could not merge independently. The slot keeps the text edge where the icons will go. */}
            <span className="note-menu-icon" aria-hidden="true" />
            {it.label}
          </button>
        </div>
      ))}
    </div>
  );
}
