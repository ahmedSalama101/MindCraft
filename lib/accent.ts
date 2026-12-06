/** The accent hue, turned into the three tokens the stylesheet needs.
 *
 *  One hue has three jobs and three different contrast problems (see the comment at the top of
 *  app/globals.css): a fill, the text that sits on that fill, and the hue used as text on the page
 *  background. A picker that set one value would hand people a colour that fails AA as text - Signal Lime
 *  is 1.50:1 on the light background - so the hue is what the person chooses and the other two are derived
 *  here, by the same rule the design system states: 4.5:1 for text, 3:1 for a focus ring.
 *
 *  The fill itself is no longer "the hue at one fixed saturation and lightness". That model was pinned to
 *  the lime the app used to ship, and it cannot express the direction's blue: at the lime's saturation and
 *  lightness, hue 227 comes out as #6D84D8, a periwinkle, because HSL lightness is not perceptual - the
 *  same HSL lightness is a deep blue and a glowing yellow. So the wheel is now built in two perceptual
 *  bounds around the brand colour (ADR-0025):
 *
 *    - saturation falls away from the brand's hue, so no other hue is louder than the brand;
 *    - a lightness ceiling in OKLab stops the yellow-green band from glowing;
 *    - and the text on the fill is held at 4.5:1 by moving the fill away from its own text colour, never by
 *      flipping the text from white to black within a family.
 *
 *  Everything is a pure function of the hue and the theme, so it can be checked without a browser.
 */

export type Rgb = { r: number; g: number; b: number };
export type AccentTheme = "dark" | "light";

/** The page background each theme paints, which is what the text token is measured against. */
const BACKGROUND: Record<AccentTheme, Rgb> = {
  dark: { r: 12, g: 13, b: 16 },
  light: { r: 241, g: 240, b: 236 },
};

/** Text on the fill is one of these two, never the hue itself: a fill is a surface, and text on it has to
 *  be the darkest ink or the lightest paper to stand a chance at 4.5:1. */
const INK: Rgb = { r: 19, g: 21, b: 26 };
const PAPER: Rgb = { r: 255, g: 255, b: 255 };
const ON_FILL: Rgb[] = [INK, PAPER];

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

/** HSL to RGB, the one conversion this file needs to build a fill. */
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

/* ---- OKLab, for the two perceptual bounds ------------------------------------------------------
   Björn Ottosson's space (the one CSS `oklch()` uses). Only two facts are needed from it: how light a
   colour looks, and how chromatic it is, both of which HSL gets wrong in exactly the places this wheel
   needs them right. The matrices are his published constants; nothing here is fitted. */
type Lab = { L: number; a: number; b: number };

function srgbToOklab(rgb: Rgb): Lab {
  const lin = (v: number) => {
    const s = v / 255;
    return s <= 0.04045 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4);
  };
  const r = lin(rgb.r);
  const g = lin(rgb.g);
  const b = lin(rgb.b);
  const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b);
  const m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b);
  const s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b);
  return {
    L: 0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s,
    a: 1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s,
    b: 0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s,
  };
}

/** How light the colour looks, 0 to 1. HSL's `l` is not this: at HSL lightness 59 a yellow is 0.93 here
 *  and the brand blue is 0.55, which is why a wheel pinned in HSL glows in one band and not the other. */
export function perceptualLightness(rgb: Rgb): number {
  return srgbToOklab(rgb).L;
}

/** How chromatic the colour looks. Used to keep every hue at or under the brand's own chroma. */
export function perceptualChroma(rgb: Rgb): number {
  const { a, b } = srgbToOklab(rgb);
  return Math.hypot(a, b);
}

/** The brand accent: the direction's blue, the colour the app ships and the colour the picker must be able
 *  to reproduce. Everything below is measured against it. */
export const BRAND: Rgb = { r: 47, g: 91, b: 255 };
const BRAND_CHROMA = perceptualChroma(BRAND);
const BRAND_LIGHTNESS = 59.2;
/** The hue value the brand sits on, in the same degrees the picker stores. */
export const BRAND_HUE = 227.3;
/** How much saturation the far side of the wheel gives up. 45 keeps red and amber dusty rather than neon
 *  while leaving the blue band at full strength. */
const FAR_SATURATION_LOSS = 45;
/** The lightness ceiling for a fill, in OKLab. Above this a yellow-green reads as a warning colour. */
const LIGHTNESS_CEILING = 0.8;

/** The shortest distance between two hues on the wheel, 0 to 180. */
function hueDistance(a: number, b: number): number {
  return Math.abs(((a - b + 180) % 360 + 360) % 360 - 180);
}

/** The saturation and HSL lightness a hue is painted at, before any contrast correction. Saturation falls
 *  from 100 at the brand to 55 at the far side; lightness starts at the brand's and is lowered only as far
 *  as the perceptual ceiling requires. */
function fillGeometry(hue: number): { s: number; l: number } {
  const d = hueDistance(hue, BRAND_HUE);
  let s = 100 - FAR_SATURATION_LOSS * Math.pow(d / 180, 0.85);
  let l = BRAND_LIGHTNESS;

  const tooLight = () => perceptualLightness(hslToRgb(hue, s, l)) > LIGHTNESS_CEILING;
  if (tooLight()) {
    let lo = 0;
    let hi = l;
    for (let i = 0; i < 24; i++) {
      const mid = (lo + hi) / 2;
      if (perceptualLightness(hslToRgb(hue, s, mid)) > LIGHTNESS_CEILING) hi = mid;
      else lo = mid;
    }
    l = lo;
  }

  // The chroma ceiling is a guarantee, not an approximation: neighbouring hues can sit a shade above the
  // brand's own chroma at the same saturation, so the saturation comes down until the fill is under it.
  if (perceptualChroma(hslToRgb(hue, s, l)) > BRAND_CHROMA) {
    let lo = 0;
    let hi = s;
    for (let i = 0; i < 24; i++) {
      const mid = (lo + hi) / 2;
      if (perceptualChroma(hslToRgb(hue, mid, l)) > BRAND_CHROMA) hi = mid;
      else lo = mid;
    }
    s = lo;
    // Lowering saturation barely moves lightness, but it can move it, so the ceiling is checked once more.
    if (tooLight()) {
      let a = 0;
      let b = l;
      for (let i = 0; i < 24; i++) {
        const mid = (a + b) / 2;
        if (perceptualLightness(hslToRgb(hue, s, mid)) > LIGHTNESS_CEILING) b = mid;
        else a = mid;
      }
      l = a;
    }
  }
  return { s, l };
}

/** The fill before any contrast correction: the hue at its place on the wheel. */
export function accentFill(hue: number): Rgb {
  const { s, l } = fillGeometry(hue);
  return hslToRgb(hue, s, l);
}

/** Text on a fill has to reach AA. The hue used *as text* is held to a higher floor: 4.53 passes, but it
 *  passes by three thousandths, and the walk stops at the first step that clears whatever floor it is given,
 *  so a 4.5 floor makes the link colour's readability a function of which hue someone picked. At 5:1 every
 *  hue has the same margin and the floor is a property of the design rather than of the arithmetic. */
const TEXT_MIN = 4.5;
const INK_MIN = 5;

/** The better of ink and paper on a surface, with the ratio it reaches. */
function bestInk(surface: Rgb): { ink: Rgb; ratio: number } {
  return ON_FILL.map((ink) => ({ ink, ratio: contrast(ink, surface) })).reduce((a, b) => (b.ratio > a.ratio ? b : a));
}

/** The fill the person sees. If neither ink nor paper reaches 4.5:1 on the plain fill, the fill moves away
 *  from the text colour that won rather than the text flipping: a light fill gets lighter until dark text
 *  passes, a dark fill gets deeper until white passes. That is what keeps a family's buttons consistent -
 *  a white label on the blue and the purple, a dark one everywhere else - instead of one control in the
 *  same row flipping to the other colour. */
function legibleFill(hue: number): Rgb {
  const { s, l } = fillGeometry(hue);
  const plain = hslToRgb(hue, s, l);
  const winner = bestInk(plain).ink;
  if (contrast(winner, plain) >= TEXT_MIN) return plain;
  const step = winner === PAPER ? -0.1 : 0.1;
  for (let v = l + step; v >= 0 && v <= 100; v += step) {
    const candidate = hslToRgb(hue, s, v);
    if (contrast(winner, candidate) >= TEXT_MIN) return candidate;
  }
  return plain;
}

/** The hue as text on the page: walks lightness away from the background, lighter on a dark page and darker
 *  on a light one, from the fill's own lightness to the first step that reaches 5:1. White on the dark page
 *  and black on the light page both pass, so the walk always ends with a passing colour. */
function legibleInk(hue: number, theme: AccentTheme): Rgb {
  const bg = BACKGROUND[theme];
  const { s, l } = fillGeometry(hue);
  const dir = theme === "dark" ? 1 : -1;
  for (let v = l; v >= 0 && v <= 100; v += dir * 0.5) {
    const candidate = hslToRgb(hue, s, v);
    if (contrast(candidate, bg) >= INK_MIN) return candidate;
  }
  return theme === "dark" ? PAPER : INK;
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
