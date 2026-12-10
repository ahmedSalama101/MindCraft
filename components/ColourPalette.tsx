"use client";
/** The colour picker, shared by the folder row and the note dot.
 *
 *  A hue is what a person chooses; saturation and lightness belong to the interface, so a colour picked in
 *  light mode cannot turn unreadable in dark mode. The same twelve hues in both places, because a note and a
 *  folder are coloured by the same act.
 */
export const COLOUR_HUES = [0, 22, 42, 68, 96, 150, 178, 205, 232, 265, 296, 326];

export default function ColourPalette({ hue, onPick, clearLabel }: { hue: number | null; onPick: (hue: number | null) => void; clearLabel: string }) {
  return (
    <>
      <div className="px-1 pb-1.5 text-[10px] font-semibold uppercase tracking-[0.09em] text-dim">Colour</div>
      <div className="grid grid-cols-6 gap-1.5 px-1">
        {COLOUR_HUES.map((h) => (
          <button
            key={h}
            aria-label={`Colour ${h}`}
            onClick={() => onPick(h)}
            className={`h-6 w-6 rounded-full ${hue !== null && Math.abs(hue - h) < 1 ? "ring-2 ring-ink ring-offset-2 ring-offset-[rgb(var(--panel))]" : ""}`}
            style={{ background: `hsl(${h} 62% 52%)` }}
          />
        ))}
      </div>
      <button
        onClick={() => onPick(null)}
        className="mt-2 w-full rounded-md px-2 py-1.5 text-start text-xs text-dim active:bg-[rgb(var(--sunken))]"
      >{clearLabel}</button>
    </>
  );
}
