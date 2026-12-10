"use client";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import type { Space } from "@/lib/spaces";

type Props = {
  /** The spaces a person can open, in the order they were made. */
  live: Space[];
  /** Soft-deleted spaces, newest first. Nothing is purged, so this is where "nothing was deleted" is seen. */
  deleted: Space[];
  currentId: string;
  /** The trigger. The menu anchors to it and gives focus back to it on close. */
  trigger: HTMLElement | null;
  onClose: () => void;
  onSwitch: (id: string) => void;
  onCreate: () => void;
  onRename: () => void;
  onDelete: () => void;
  onRestore: (id: string) => void;
};

const WIDTH = 260;
const GAP = 8;

/** One row of the space menu. `checked` is the space that is open; `disabled` with `hint` is the delete of
 *  the last space, which the data layer refuses (lib/spaces.ts, LastSpace) and which is said here before it
 *  is pressed rather than after. */
type Row = {
  id: string;
  label: string;
  onSelect?: () => void;
  checked?: boolean;
  disabled?: boolean;
  hint?: string;
  danger?: boolean;
};

const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

/**
 * The space switcher: the name of the notebook the app is showing, and the list it can show instead.
 *
 * It is a real menu, the way the note menu is: `role="menu"` with `role="menuitem"` rows, roving focus with
 * the arrow keys, Home and End, Esc to close, Tab to close and move on, and focus back on the trigger. It
 * anchors to the row that opened it and flips when there is no room below.
 *
 * What it deliberately does not have: a count of notes per space. That count means reading every space's
 * record each time the menu opens, and the switcher is opened far more often than it changes anything.
 */
export default function SpaceMenu({ live, deleted, currentId, trigger, onClose, onSwitch, onCreate, onRename, onDelete, onRestore }: Props) {
  const panel = useRef<HTMLDivElement>(null);
  const rows = useRef<(HTMLButtonElement | null)[]>([]);
  const [pos, setPos] = useState<{ left: number; top: number } | null>(null);

  // Measure, then place. The panel is invisible until this runs, so a wrong guess is never painted.
  useLayoutEffect(() => {
    const el = panel.current;
    const row = trigger;
    if (!el || !row) return;
    const r = row.getBoundingClientRect();
    const height = el.getBoundingClientRect().height;
    const rtl = getComputedStyle(row).direction === "rtl";
    const preferred = rtl ? r.right - WIDTH : r.left;
    const left = Math.max(GAP, Math.min(preferred, window.innerWidth - WIDTH - GAP));
    const down = r.bottom + height <= window.innerHeight - GAP;
    const top = down ? r.bottom + 4 : Math.max(GAP, r.top - height - 4);
    setPos({ left, top });
  }, [trigger]);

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

  const only = live.length <= 1;
  const rowsFor: Row[] = [
    ...live.map((space) => ({ id: space.id, label: space.name, checked: space.id === currentId, onSelect: () => onSwitch(space.id) })),
    { id: "new", label: "New space…", onSelect: onCreate },
    { id: "rename", label: "Rename this space…", onSelect: onRename },
    {
      id: "delete",
      label: "Delete this space…",
      danger: true,
      disabled: only,
      ...(only ? { hint: "A device needs at least one space." } : {}),
      ...(only ? {} : { onSelect: onDelete }),
    },
  ];

  const draw = (row: Row, at: number) => {
    return (
      <div key={row.id}>
        {row.danger && <div role="separator" className="mx-1.5 my-1.5 border-t border-line" />}
        <button
          ref={(el) => { rows.current[at] = el; }}
          role="menuitem"
          type="button"
          tabIndex={-1}
          disabled={row.disabled}
          aria-current={row.checked ? "true" : undefined}
          onClick={() => { if (row.disabled) return; onClose(); row.onSelect?.(); }}
          className={`note-menu-row ${row.danger ? "note-menu-danger" : ""} ${row.disabled ? "opacity-50" : ""}`}
        >
          <span className="note-menu-icon" aria-hidden="true">{row.checked ? "✓" : ""}</span>
          <span className="min-w-0 flex-1 truncate text-start" dir="auto">{row.label}</span>
        </button>
        {row.hint && <p className="px-3 pb-1 text-xs text-dim">{row.hint}</p>}
      </div>
    );
  };

  return (
    <div
      ref={panel}
      role="menu"
      aria-label="Spaces"
      style={{ left: pos?.left ?? -9999, top: pos?.top ?? -9999, width: WIDTH, maxHeight: "70vh" }}
      className="note-menu motion-pop fixed z-40 overflow-auto p-1.5"
    >
      <div className="px-3 py-1.5 text-xs text-dim">Spaces</div>
      {rowsFor.map((row, at) => draw(row, at))}
      {deleted.length > 0 && (
        <>
          <div role="separator" className="mx-1.5 my-1.5 border-t border-line" />
          <div className="px-3 py-1.5 text-xs text-dim">Deleted ({plural(deleted.length, "space", "spaces")})</div>
          {deleted.map((space, i) =>
            draw(
              { id: `restore:${space.id}`, label: `Restore “${space.name}”`, onSelect: () => onRestore(space.id) },
              rowsFor.length + i,
            ),
          )}
        </>
      )}
    </div>
  );
}
