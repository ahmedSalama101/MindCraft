/** The accent hue, turned into the three tokens the stylesheet needs.
 *
 *  One hue has three jobs and three different contrast problems (see the comment at the top of
 *  app/globals.css): a fill, the text that sits on that fill, and the hue used as text on the page
 *  background. A picker that set one value would hand people a colour that fails AA as text - Signal Lime
 *  is 1.50:1 on the light background - so the hue is what the person chooses and the other two are derived
 *  here, by the same rule the design system states: 4.5:1 for text, 3:1 for a focus ring.
 *
 *  Everything is a pure function of the hue and the theme, so it can be checked without a browser.
 */

export type Rgb = { r: number; g: number; b: number };
export type AccentTheme = "dark" | "light";

/** The page background each theme paints, which is what the text token is measured against. */
const BACKGROUND: Record<AccentTheme, Rgb> = {
  dark: { r: 17, g: 21, b: 27 },
  light: { r: 251, g: 250, b: 246 },
};

/** Text on the fill is one of these two, never the hue itself: a fill is a surface, and text on it has to
 *  be the darkest ink or the lightest paper to stand a chance at 4.5:1. */
const ON_FILL: Rgb[] = [
  { r: 17, g: 21, b: 27 },
  { r: 251, g: 250, b: 246 },
];

export type AccentTokens = {
  /** The fill, as chosen. */
  accent: string;
  /** Text on the fill. */
  onAccent: string;
  /** The hue as text on the page background. */
  accentInk: string;
  /** The measured ratios, so the screen can show them and a test can hold them. */
  ratios: { onAccent: number; accentInk: number };
};

/** HSL to RGB, the one conversion this file needs. */
export function hslToRgb(h: number, s: number, l: number): Rgb {
  const hue = ((h % 360) + 360) % 360;
  const sat = s / 100;
  const light = l / 100;
  const c = (1 - Math.abs(2 * light - 1)) * sat;
  const x = c * (1 - Math.abs(((hue / 60) % 2) - 1));
  const m = light - c / 2;
  const [r1, g1, b1] =
    hue < 60 ? [c, x, 0] :
    hue < 120 ? [x, c, 0] :
    hue < 180 ? [0, c, x] :
    hue < 240 ? [0, x, c] :
    hue < 300 ? [x, 0, c] :
    [c, 0, x];
  return {
    r: Math.round((r1 + m) * 255),
    g: Math.round((g1 + m) * 255),
    b: Math.round((b1 + m) * 255),
  };
}

export function toHex({ r, g, b }: Rgb): string {
  const part = (n: number) => Math.max(0, Math.min(255, Math.round(n))).toString(16).padStart(2, "0");
  return `#${part(r)}${part(g)}${part(b)}`;
}

/** WCAG 2.1 relative luminance. */
export function luminance({ r, g, b }: Rgb): number {
  const channel = (v: number) => {
    const s = v / 255;
    return s <= 0.03928 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4);
  };
  return 0.2126 * channel(r) + 0.7152 * channel(g) + 0.0722 * channel(b);
}

/** WCAG 2.1 contrast ratio, 1:1 to 21:1. */
export function contrast(a: Rgb, b: Rgb): number {
  const la = luminance(a);
  const lb = luminance(b);
  const [hi, lo] = la >= lb ? [la, lb] : [lb, la];
  return (hi + 0.05) / (lo + 0.05);
}

/** The saturation and lightness every hue is painted at: measured off the shipped Signal Lime (197 216 109),
 *  so the default hue reproduces the accent the app has always had and a new hue looks like it belongs to the
 *  same family rather than like a colour picker's swatch. */
const FILL_SATURATION = 57.8;
const FILL_LIGHTNESS = 63.7;

/** The fill before any correction: the chosen hue at the design system's saturation and lightness. */
export function accentFill(hue: number): Rgb {
  return hslToRgb(hue, FILL_SATURATION, FILL_LIGHTNESS);
}

const TEXT_MIN = 4.5;

/** The better of ink and paper on a surface, with the ratio it reaches. */
function bestInk(surface: Rgb): { ink: Rgb; ratio: number } {
  return ON_FILL.map((ink) => ({ ink, ratio: contrast(ink, surface) })).reduce((a, b) => (b.ratio > a.ratio ? b : a));
}

/** The fill the person sees for a hue. Mid-lightness blues and violets (about hue 236 to 253) are too dark
 *  for ink and too light for paper, so neither reaches 4.5:1 on the plain fill. For those the fill moves,
 *  as little as it can, lighter until ink passes or darker until paper passes. Every other hue is the plain
 *  fill, unchanged. A lightness of 0 or 100 always passes, so the search always ends. */
function legibleFill(hue: number): Rgb {
  const plain = accentFill(hue);
  if (bestInk(plain).ratio >= TEXT_MIN) return plain;
  for (let d = 0.5; d <= 100; d += 0.5) {
    for (const l of [FILL_LIGHTNESS + d, FILL_LIGHTNESS - d]) {
      if (l < 0 || l > 100) continue;
      const candidate = hslToRgb(hue, FILL_SATURATION, l);
      if (bestInk(candidate).ratio >= TEXT_MIN) return candidate;
    }
  }
  return plain;
}

/** The hue as text on the page: walks lightness away from the background, lighter on a dark page and darker
 *  on a light one, from the fill's own lightness to the first step that reaches 4.5:1. White on the dark
 *  page and black on the light page both pass, so the walk always ends with a passing colour. */
function legibleInk(hue: number, theme: AccentTheme): Rgb {
  const bg = BACKGROUND[theme];
  const dir = theme === "dark" ? 1 : -1;
  for (let l = FILL_LIGHTNESS; l >= 0 && l <= 100; l += dir * 0.5) {
    const candidate = hslToRgb(hue, FILL_SATURATION, l);
    if (contrast(candidate, bg) >= TEXT_MIN) return candidate;
  }
  return theme === "dark" ? { r: 255, g: 255, b: 255 } : { r: 0, g: 0, b: 0 };
}

/** The tokens for a hue in a theme. Both text ratios are at least 4.5:1 for every hue in both themes: the
 *  guarantee is the code above, not a property of the hue, and lib/accent.test.ts sweeps every hue to hold it. */
export function accentTokens(hue: number, theme: AccentTheme): AccentTokens {
  const fill = legibleFill(hue);
  const { ink, ratio } = bestInk(fill);
  const text = legibleInk(hue, theme);
  return {
    accent: toHex(fill),
    onAccent: toHex(ink),
    accentInk: toHex(text),
    ratios: { onAccent: ratio, accentInk: contrast(text, BACKGROUND[theme]) },
  };
}

/** The token layer stores channels as an "R G B" triplet so Tailwind can add an alpha; a hex string is what
 *  the maths produces, so this is the one place the two meet. */
export function hexToTriplet(hex: string): string {
  const clean = hex.replace("#", "");
  const r = parseInt(clean.slice(0, 2), 16);
  const g = parseInt(clean.slice(2, 4), 16);
  const b = parseInt(clean.slice(4, 6), 16);
  return `${r} ${g} ${b}`;
}
