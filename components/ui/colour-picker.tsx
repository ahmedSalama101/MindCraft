"use client";
/** The custom-colour slot, as a shadcn-style composed control.
 *
 *  shadcn has no colour picker of its own; its recipe for one is a Popover, a hex Input and a third-party
 *  wheel, which is what this is: `react-colorful` for the wheel (no dependencies, keyboard-reachable
 *  saturation/hue sliders of its own) inside `components/ui/popover.tsx`, with a hex field beside it.
 *
 *  What is stored is exactly what the person chose, as `#rrggbb`. Nothing here adjusts the colour: the graph
 *  lowers its lightness later, only as far as legibility needs, and that is a different decision made in a
 *  different place.
 */
import { useState } from "react";
import { HexColorPicker } from "react-colorful";
// The wheel's styles live in app/globals.css: react-colorful injects them at runtime, and this app's CSP
// forbids inline styles, so they are served with the app instead.
import { Popover, PopoverContent, PopoverTrigger } from "./popover";
import { cn } from "@/lib/utils";

const HEX = /^#[0-9a-f]{6}$/i;

/** A `#rrggbb` string, from what the wheel or the field produced. */
export function normaliseHex(input: string): string | null {
  const raw = input.trim().replace(/^#?/, "#");
  if (/^#[0-9a-f]{3}$/i.test(raw)) return `#${raw[1]}${raw[1]}${raw[2]}${raw[2]}${raw[3]}${raw[3]}`.toLowerCase();
  return HEX.test(raw) ? raw.toLowerCase() : null;
}

export function ColourPicker({
  value,
  onChange,
  chosen,
  onClose,
  label = "Pick any colour",
  testId = "colour-custom",
}: {
  /** The colour the swatch shows, `#rrggbb`. */
  value: string;
  /** A colour the person picked, already `#rrggbb`. Called as they drag, so the app follows the wheel. */
  onChange: (hex: string) => void;
  /** True when the colour in use came from here rather than from a preset. */
  chosen: boolean;
  /** Called when the panel closes. The wheel reports a colour on every move, so the surface around it must
   *  wait for this before it closes itself: otherwise the first pixel of a drag dismisses the picker. */
  onClose?: () => void;
  label?: string;
  testId?: string;
}) {
  const [open, setOpen] = useState(false);
  /** The field's own text while the person is typing in it, and null the rest of the time: then it shows the
   *  colour, so the wheel and the field can never disagree. */
  const [typing, setTyping] = useState<string | null>(null);
  const field = typing ?? value;

  const commit = (hex: string) => {
    const next = normaliseHex(hex);
    if (next) onChange(next);
  };

  return (
    <Popover open={open} onOpenChange={(next) => { setOpen(next); if (!next) onClose?.(); }}>
      <PopoverTrigger asChild>
        <button
          type="button"
          aria-label={label}
          aria-expanded={open}
          data-testid={testId}
          className={cn(
            "relative flex h-6 w-6 items-center justify-center rounded-full border border-line",
            chosen && "ring-2 ring-ink ring-offset-2 ring-offset-[rgb(var(--panel))]",
          )}
          style={chosen ? { background: value } : undefined}
        >
          {!chosen && <span aria-hidden="true" className="text-[13px] leading-none text-dim">+</span>}
        </button>
      </PopoverTrigger>
      <PopoverContent className="w-[17rem]" aria-label="Colour">
        <div className="space-y-3">
          <HexColorPicker color={value} onChange={commit} style={{ width: "100%", height: "9.5rem" }} />
          <div className="flex items-center gap-2">
            <span
              aria-hidden="true"
              className="h-8 w-8 shrink-0 rounded-md border border-line"
              style={{ background: value }}
            />
            <input
              value={field}
              onChange={(e) => {
                setTyping(e.target.value);
                const next = normaliseHex(e.target.value);
                if (next) onChange(next);
              }}
              onBlur={() => setTyping(null)}
              aria-label="Colour hex"
              autoCapitalize="off"
              autoComplete="off"
              spellCheck={false}
              className="min-w-0 flex-1 rounded-md border border-line bg-bg px-2 py-1.5 text-sm tabular-nums outline-none focus:border-ink"
            />
          </div>
          <p className="text-[11px] leading-relaxed text-dim">Saved exactly as you pick it. The graph dims it only as far as the dark background needs.</p>
        </div>
      </PopoverContent>
    </Popover>
  );
}
