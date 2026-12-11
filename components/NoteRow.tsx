"use client";
import { memo } from "react";
import { type OpenMenu, useRowMenu } from "./useRowMenu";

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
  /** One grey line of the note's own words, so a row can be recognised without opening it. */
  preview?: string;
  /** True for a note the assistant wrote. The row says so, because a note he did not write must be one he can
   *  tell apart at a glance rather than by opening it. */
  written?: boolean;
  /** The colour the note is drawn in, from the one reader (lib/note-colour.ts). Absent when it has none. */
  colour?: string | null;
  /** Opens the colour palette for this note. The dot is the control; the row's long press reaches the same
   *  palette through the row menu, so a thumb that never hits a 12px dot still gets there. */
  onColour?: (id: string, el: HTMLElement) => void;
  /** The note's tags, as one string ("work, ideas"). A string rather than a list because this row is
   *  memoised: a new array on every render would make every row re-render on every keystroke, which is the
   *  cost this component exists to avoid. Absent when the note has none. */
  tags?: string;
  selected: boolean;
  onOpen: (id: string) => void;
  /** Opens the row's menu. The row is the anchor and the element focus returns to. */
  onMenu?: OpenMenu;
  /** True while this row's menu is open, so the row keeps the acknowledgement fill behind it. */
  menuOpen?: boolean;
  /** Test instrumentation. The memo is the thing under test and a render count is how a test sees it;
   *  it is optional and costs nothing when absent. */
  onRender?: (id: string) => void;
};

export const NoteRow = memo(function NoteRow({ id, title, preview, written, tags, colour, onColour, selected, onOpen, onMenu, menuOpen, onRender }: NoteRowProps) {
  onRender?.(id);
  const { pressing, handlers, swallowClick } = useRowMenu(id, onMenu);

  return (
    // The dot sits beside the row rather than inside it: a button inside a button is not valid, and the two
    // do different things - one colours the note, the other opens it.
    <div className={`flex items-center gap-1 rounded-md ${selected ? "bg-line" : ""}`}>
      {onColour ? (
        <button
          aria-label={`Colour for ${title}`}
          onClick={(e) => { e.stopPropagation(); onColour(id, e.currentTarget); }}
          className={`ms-2 h-3 w-3 shrink-0 rounded-full border ${colour ? "border-transparent" : "border-line-strong"}`}
          style={colour ? { background: colour } : undefined}
        />
      ) : null}
    <button
      onClick={() => { if (swallowClick()) return; onOpen(id); }}
      {...handlers}
      className={`block min-w-0 flex-1 select-none rounded-md [-webkit-touch-callout:none] px-3 py-2.5 text-start active:bg-line ${menuOpen || pressing ? "note-row-pressing" : ""}`}
      dir="auto"
    >
      <span className={`block truncate text-[15px] ${selected ? "text-accent" : ""}`}>{title}</span>
      {/* The mark is its own element after the title, never part of it: the row's title has to stay exactly
          the note's name, which is what the list, the search and the tests all match on. */}
      {written ? <span className="mt-0.5 inline-block rounded bg-line px-1 text-[10px] uppercase tracking-wide text-dim">AI</span> : null}
      {preview ? <span className="mt-0.5 block truncate text-xs text-dim">{preview}</span> : null}
      {/* The tags are on the row so a note says what it is about without being opened. Three is what fits
          on one line at this width; the count says the rest are there. */}
      {tags ? <span className="mt-0.5 block truncate text-[11px] text-dim">{tags.split(", ").slice(0, 3).map((t) => `#${t}`).join(" ")}{tags.split(", ").length > 3 ? ` +${tags.split(", ").length - 3}` : ""}</span> : null}
    </button>
    </div>
  );
});
