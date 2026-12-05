"use client";
import { accentTokens, type AccentTheme } from "@/lib/accent";

/** The accent hue control: one slider, the colour it produces, and the two ratios the tokens were built to
 *  meet. It is its own component so the numbers it shows and the tokens the stylesheet gets come from one
 *  call to `accentTokens`, and so the screen reads as "here is what this colour measures" rather than as a
 *  swatch that hopes. */
export default function AccentPicker({
  hue,
  theme,
  onHueChange,
  onHueCommit,
}: {
  hue: number;
  theme: AccentTheme;
  /** Called on every step, for painting. Must be cheap. */
  onHueChange: (hue: number) => void;
  /** Called once the person lets go of the slider, for saving. */
  onHueCommit: () => void;
}) {
  const tokens = accentTokens(hue, theme);
  return (
    <div className="mb-3 rounded-lg bg-panel p-3">
      <label htmlFor="accent-hue" className="mb-2 block text-sm">
        Accent hue
      </label>
      <input
        id="accent-hue"
        type="range"
        min={0}
        max={360}
        step={1}
        value={hue}
        onChange={(e) => onHueChange(Number(e.target.value))}
        onPointerUp={onHueCommit}
        onKeyUp={onHueCommit}
        onBlur={onHueCommit}
        aria-describedby="accent-ratios"
        className="h-11 w-full"
      />
      <div id="accent-ratios" className="mt-1 flex items-center gap-2 text-xs text-dim">
        <span aria-hidden="true" className="h-6 w-6 shrink-0 rounded-full border border-line" style={{ backgroundColor: tokens.accent }} />
        <span className="font-mono">{hue}&deg;</span>
        <span>
          text on the fill {tokens.ratios.onAccent.toFixed(1)}:1, the hue as text {tokens.ratios.accentInk.toFixed(1)}:1
        </span>
      </div>
      <p className="mt-1 text-xs text-dim">
        Both are measured: for every hue, the text on the fill and the hue as text reach 4.5:1. Where a hue cannot, the fill is nudged lighter or darker until it does.
      </p>
    </div>
  );
}
