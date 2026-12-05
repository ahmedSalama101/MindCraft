"use client";
import { memo } from "react";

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
  /** Test instrumentation. The memo is the thing under test and a render count is how a test sees it;
   *  it is optional and costs nothing when absent. */
  onRender?: (id: string) => void;
};

export const NoteRow = memo(function NoteRow({ id, title, selected, onOpen, onRender }: NoteRowProps) {
  onRender?.(id);
  return (
    <button
      onClick={() => onOpen(id)}
      className={`block w-full truncate rounded-md border-s-2 px-3 py-2.5 text-start text-[15px] ${selected ? "border-s-on-accent-2 bg-accent-2 text-on-accent-2" : "border-s-transparent hover:bg-sunken active:bg-line"}`}
      dir="auto"
    >
      {title}
    </button>
  );
});
