/** The colours a person picks for a note or a folder, and the one place that decides what they look like.
 *
 *  Two things changed here. The presets are no longer twelve hues that the interface paints at a fixed
 *  saturation and lightness: they are eight chosen colours, each picked to hold up twice - as a swatch and an
 *  accent in the app, and as a dot on the graph - on both the paper and the near-black canvas. And a person can
 *  now pick any colour at all, which means the stored value has to be able to hold one.
 *
 *  STORED FORM. A colour is stored exactly as chosen. A hue written by an older build (`color: 205`) is still
 *  read, and still means what it meant: that hue at the interface's saturation and lightness. A free colour is
 *  stored as `#rrggbb`. Nothing rewrites an existing value, so a note keeps the colour it had.
 *
 *  WHAT IS NOT TRUSTED. A free colour can be anything, including something unreadable on the current theme. It
 *  is never refused and never replaced: the graph lowers its lightness only as far as legibility needs, and the
 *  colour he chose is what the swatch and the rest of the app show.
 */

/** The eight presets. Each clears 3.4:1 against the near-black canvas and 3.7:1 against the paper, measured
 *  rather than eyeballed (lib/palette.test.ts fails if one stops clearing it), so a single swatch works in both
 *  themes and the graph never has to invent a second version of a colour somebody picked. */
export const PRESETS: readonly string[] = [
  "#5E7CA6", // slate blue
  "#8A6E3C", // sand
  "#4F7A55", // moss
  "#94574F", // clay
  "#6B5F94", // violet
  "#3F7A76", // teal
  "#8A5A6E", // rose
  "#6E6B57", // stone
];

export type StoredColour = { kind: "hue"; hue: number } | { kind: "hex"; hex: string };

const HEX = /^#([0-9a-f]{3}|[0-9a-f]{6})$/i;

/** Reads what a note or a folder holds. A bare number is a hue from an older build; a `#rrggbb` is a colour
 *  somebody chose. Anything else is not a colour and reads as none. */
export function parseColour(raw: unknown): StoredColour | null {
  if (typeof raw === "number" && Number.isFinite(raw)) {
    return { kind: "hue", hue: ((Math.round(raw) % 360) + 360) % 360 };
  }
  const text = String(raw ?? "").trim();
  if (HEX.test(text)) {
    const hex = text.length === 4 ? `#${text[1]}${text[1]}${text[2]}${text[2]}${text[3]}${text[3]}` : text;
    return { kind: "hex", hex: hex.toLowerCase() };
  }
  if (/^\d{1,3}$/.test(text)) {
    const n = Number(text);
    if (n >= 0 && n < 360) return { kind: "hue", hue: n };
  }
  return null;
}

/** The value to store for a colour that was just picked. */
export const storeColour = (colour: StoredColour): number | string => (colour.kind === "hue" ? colour.hue : colour.hex);

/** What the app draws for a stored colour. A hue keeps the interface's saturation and lightness, which is what
 *  every note and folder coloured before this file existed looks like; a chosen colour is drawn as chosen. */
export function colourCss(value: StoredColour | null): string | null {
  if (!value) return null;
  return value.kind === "hue" ? `hsl(${value.hue} 62% 52%)` : value.hex;
}

const channels = (hex: string): [number, number, number] => {
  const h = hex.replace("#", "");
  return [0, 2, 4].map((i) => parseInt(h.slice(i, i + 2), 16)) as [number, number, number];
};

const luminance = ([r, g, b]: [number, number, number]): number => {
  const f = (c: number) => {
    const v = c / 255;
    return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(b);
};

/** WCAG contrast of two colours, 1 to 21. */
export function contrast(a: string, b: string): number {
  const la = luminance(channels(a));
  const lb = luminance(channels(b));
  const [hi, lo] = la > lb ? [la, lb] : [lb, la];
  return (hi + 0.05) / (lo + 0.05);
}

/** The same colour, moved only in lightness, until it clears `floor` against `background`.
 *
 *  This is the one adjustment the graph makes to a colour somebody chose: hue and saturation are theirs and are
 *  never touched, and a colour that already reads is returned unchanged. `dark` says which way to move - on the
 *  near-black canvas a colour is lightened, on paper it is darkened - so the colour keeps its identity and only
 *  its weight changes. */
export function readableOn(hex: string, background: string, floor = 3.2, dark = true): string {
  if (contrast(hex, background) >= floor) return hex;
  const [r0, g0, b0] = channels(hex);
  // Mix towards white on a dark background and towards black on a light one, in small steps, until it clears.
  for (let step = 1; step <= 20; step += 1) {
    const t = step / 20;
    const mix = (c: number) => Math.round(dark ? c + (255 - c) * t : c * (1 - t));
    const candidate = `#${[mix(r0), mix(g0), mix(b0)].map((c) => c.toString(16).padStart(2, "0")).join("")}`;
    if (contrast(candidate, background) >= floor) return candidate;
  }
  return dark ? "#ffffff" : "#000000";
}
