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

export default function ColourPalette({ value, onPick, clearLabel }: {
  value: number | string | null;
  onPick: (value: number | string | null) => void;
  clearLabel: string;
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
            onClick={() => onPick(preset)}
            className={`h-6 w-6 rounded-full ${String(current).toLowerCase() === preset.toLowerCase() ? "ring-2 ring-ink ring-offset-2 ring-offset-[rgb(var(--panel))]" : ""}`}
            style={{ background: preset }}
          />
        ))}
        {/* Any colour at all. The input is the operating system's picker, so it is the one the person already
            knows, and the swatch beside it shows what they chose. */}
        <label
          className={`relative flex h-6 w-6 cursor-pointer items-center justify-center rounded-full border border-line ${chosen ? "ring-2 ring-ink ring-offset-2 ring-offset-[rgb(var(--panel))]" : ""}`}
          style={chosen && current ? { background: current } : undefined}
          aria-label="Pick any colour"
          data-testid="colour-custom"
        >
          {!chosen && <span aria-hidden="true" className="text-[13px] leading-none text-dim">+</span>}
          <input
            type="color"
            value={chosen && current ? toHex(current) : "#8FA9C7"}
            onChange={(e) => onPick(e.target.value)}
            className="absolute inset-0 h-full w-full cursor-pointer opacity-0"
            aria-label="Choose a colour"
          />
        </label>
      </div>
      <button
        onClick={() => onPick(null)}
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
