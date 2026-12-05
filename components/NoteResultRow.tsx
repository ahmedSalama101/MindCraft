"use client";
import { memo } from "react";
import { type OpenMenu, useRowMenu } from "./useRowMenu";

/** A search result: the title, and under it the line that matched. It opens the same note menu as a row in
 *  the list, by the same long press, right click or keyboard, so a note behaves the same wherever it is
 *  shown. Only primitives in the props, for the same reason as NoteRow. */
export const NoteResultRow = memo(function NoteResultRow({
  id, title, detail, onOpen, onMenu, menuOpen,
}: {
  id: string;
  title: string;
  detail: string;
  onOpen: (id: string) => void;
  onMenu?: OpenMenu;
  menuOpen?: boolean;
}) {
  const { pressing, handlers, swallowClick } = useRowMenu(id, onMenu);
  return (
    <button
      onClick={() => { if (swallowClick()) return; onOpen(id); }}
      {...handlers}
      className={`block w-full select-none rounded-md px-3 py-2.5 text-start [-webkit-touch-callout:none] active:bg-line ${menuOpen || pressing ? "note-row-pressing" : ""}`}
      dir="auto"
    >
      <div className="text-[15px]">{title}</div>
      <div className="truncate text-xs text-dim">{detail}</div>
    </button>
  );
});
