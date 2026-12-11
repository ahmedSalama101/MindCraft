"use client";
/** The colour picker, shared by the folder row and the note dot.
 *
 *  Eight presets and, next to them, any colour at all. A preset is a colour that was measured to read on both
 *  themes (lib/palette.ts), so choosing one is safe in either. A colour somebody picks themselves is kept
 *  exactly as they chose it: the app shows it as chosen, and the graph lowers its lightness only as far as
 *  legibility needs. Nothing here ever refuses a colour or swaps it for a near one.
 *
 *  What is stored is either a hue from an older build (`color: 205`) or the `#rrggbb` of a colour chosen here,
 *  so a note keeps the colour it already had.
 */
import { PRESETS, parseColour } from "@/lib/palette";
import dynamic from "next/dynamic";

/** The picker is loaded when the colour sheet opens, not with the app: it brings a colour wheel and a popover
 *  with it, and a person who never picks a custom colour should not pay for them on the first screen. */
const ColourPicker = dynamic(() => import("./ui/colour-picker").then((m) => m.ColourPicker), {
  ssr: false,
  loading: () => <span aria-hidden="true" className="h-6 w-6 rounded-full border border-line" />,
});

export default function ColourPalette({ value, onPick, clearLabel, onDone }: {
  value: number | string | null;
  onPick: (value: number | string | null) => void;
  clearLabel: string;
  /** Called when a choice is finished. A preset is finished when it is tapped; the custom picker when its
   *  panel closes, because its colour changes on every move of the wheel. */
  onDone?: () => void;
}) {
  const stored = parseColour(value);
  const current = stored?.kind === "hex" ? stored.hex : stored ? `hsl(${stored.hue} 62% 52%)` : null;
  const chosen = current && !PRESETS.some((preset) => preset.toLowerCase() === String(current).toLowerCase());
  return (
    <>
      <div className="px-1 pb-1.5 text-[10px] font-semibold uppercase tracking-[0.09em] text-dim">Colour</div>
      <div className="grid grid-cols-5 gap-1.5 px-1">
        {PRESETS.map((preset) => (
          <button
            key={preset}
            aria-label={`Colour ${preset}`}
            onClick={() => { onPick(preset); onDone?.(); }}
            className={`h-6 w-6 rounded-full ${String(current).toLowerCase() === preset.toLowerCase() ? "ring-2 ring-ink ring-offset-2 ring-offset-[rgb(var(--panel))]" : ""}`}
            style={{ background: preset }}
          />
        ))}
        {/* Any colour at all, from the app's own picker rather than the operating system's dialog: the wheel,
            the hex field and the swatch are one control, and it reads in both themes. */}
        <ColourPicker
          value={chosen && current ? toHex(current) : "#8FA9C7"}
          chosen={!!chosen}
          onChange={onPick}
          onClose={onDone}
        />
      </div>
      <button
        onClick={() => { onPick(null); onDone?.(); }}
        className="mt-2 w-full rounded-md px-2 py-1.5 text-start text-xs text-dim active:bg-[rgb(var(--sunken))]"
      >{clearLabel}</button>
    </>
  );
}

/** The value a colour input needs, from whatever the stored colour is. A hue from an older build is shown at
 *  the interface's own saturation and lightness, which is the colour the app has been drawing for it. */
function toHex(colour: string): string {
  if (/^#[0-9a-f]{6}$/i.test(colour)) return colour;
  const hsl = /^hsl\((\d+) 62% 52%\)$/.exec(colour);
  if (!hsl) return "#8FA9C7";
  const h = Number(hsl[1]) / 360;
  const s = 0.62;
  const l = 0.52;
  const q = l < 0.5 ? l * (1 + s) : l + s - l * s;
  const p = 2 * l - q;
  const channel = (t: number) => {
    const x = t < 0 ? t + 1 : t > 1 ? t - 1 : t;
    const v = x < 1 / 6 ? p + (q - p) * 6 * x : x < 1 / 2 ? q : x < 2 / 3 ? p + (q - p) * (2 / 3 - x) * 6 : p;
    return Math.round(v * 255).toString(16).padStart(2, "0");
  };
  return `#${channel(h + 1 / 3)}${channel(h)}${channel(h - 1 / 3)}`;
}
