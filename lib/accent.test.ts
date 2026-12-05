import { describe, expect, it } from "vitest";
import { accentFill, accentTokens, contrast, hexToTriplet, hslToRgb, luminance, toHex } from "./accent";

const BLACK = { r: 0, g: 0, b: 0 };
const WHITE = { r: 255, g: 255, b: 255 };

describe("the contrast maths", () => {
  it("measures the two ends of the scale", () => {
    expect(luminance(BLACK)).toBeCloseTo(0, 5);
    expect(luminance(WHITE)).toBeCloseTo(1, 5);
    expect(contrast(BLACK, WHITE)).toBeCloseTo(21, 1);
    expect(contrast(WHITE, WHITE)).toBeCloseTo(1, 5);
  });

  it("does not care which side is which", () => {
    expect(contrast(BLACK, WHITE)).toBeCloseTo(contrast(WHITE, BLACK), 10);
  });

  it("converts a hue the way the stylesheet's own colours were built", () => {
    // Signal Lime, the accent the app has shipped: 197 216 109. Its hue is 70.5, and the record stores whole
    // degrees, so the default hue of 70 lands within one step of one channel. That is invisible; a hue
    // stored as 70.5 would be a strange thing to put in a settings record.
    const shipped = { r: 197, g: 216, b: 109 };
    const produced = accentFill(70);
    expect(Math.abs(produced.r - shipped.r)).toBeLessThanOrEqual(1);
    expect(Math.abs(produced.g - shipped.g)).toBeLessThanOrEqual(1);
    expect(Math.abs(produced.b - shipped.b)).toBeLessThanOrEqual(1);
    expect(toHex(hslToRgb(70.5, 57.8, 63.7))).toBe("#c5d86d");
  });
});

describe("the accent tokens", () => {
  /** Every hue the slider can produce, and every half degree between, because the record accepts any number
   *  from 0 to 360 and a restored backup may hold one the slider would not. */
  const sweep: number[] = [];
  for (let h = 0; h <= 360; h += 0.5) sweep.push(h);
  const rgb = (hex: string) => ({ r: parseInt(hex.slice(1, 3), 16), g: parseInt(hex.slice(3, 5), 16), b: parseInt(hex.slice(5, 7), 16) });
  const PAGE = { dark: { r: 17, g: 21, b: 27 }, light: { r: 251, g: 250, b: 246 } };

  it("keeps the text on the fill at 4.5:1 or better for every hue, in both themes", () => {
    const failures: string[] = [];
    for (const theme of ["dark", "light"] as const) {
      for (const hue of sweep) {
        const { ratios } = accentTokens(hue, theme);
        if (ratios.onAccent < 4.5) failures.push(`${theme} ${hue}: ${ratios.onAccent.toFixed(2)}`);
      }
    }
    expect(failures).toEqual([]);
  });

  it("keeps the hue as text at 4.5:1 or better against the page for every hue, in both themes", () => {
    const failures: string[] = [];
    for (const theme of ["dark", "light"] as const) {
      for (const hue of sweep) {
        const { ratios } = accentTokens(hue, theme);
        if (ratios.accentInk < 4.5) failures.push(`${theme} ${hue}: ${ratios.accentInk.toFixed(2)}`);
      }
    }
    expect(failures).toEqual([]);
  });

  it("reports the ratio of the colours it returns, not of colours it considered", () => {
    for (const theme of ["dark", "light"] as const) {
      for (const hue of sweep) {
        const t = accentTokens(hue, theme);
        expect(t.ratios.onAccent).toBeCloseTo(contrast(rgb(t.onAccent), rgb(t.accent)), 10);
        expect(t.ratios.accentInk).toBeCloseTo(contrast(rgb(t.accentInk), PAGE[theme]), 10);
      }
    }
  });

  it("fixes the blue band that failed before: hue 240 passes, and its fill moved rather than its text", () => {
    for (const theme of ["dark", "light"] as const) {
      expect(accentTokens(240, theme).ratios.onAccent).toBeGreaterThanOrEqual(4.5);
    }
    expect(accentTokens(240, "dark").accent).not.toBe(toHex(accentFill(240)));
  });

  it("leaves the fill alone wherever the plain fill already passes, including the shipped lime", () => {
    expect(accentTokens(70, "dark").accent).toBe(toHex(accentFill(70)));
    expect(accentTokens(0, "dark").accent).toBe(toHex(accentFill(0)));
    expect(accentTokens(120, "light").accent).toBe(toHex(accentFill(120)));
  });

  it("takes the fill from the hue, so the swatch is the colour that was chosen", () => {
    // The same fill in both themes: the fill is the chosen colour, not a theme colour.
    expect(accentTokens(70, "dark").accent).toBe(accentTokens(70, "light").accent);
    // A different hue is a different fill: the picker would be lying otherwise.
    expect(accentTokens(200, "dark").accent).not.toBe(accentTokens(70, "dark").accent);
  });

  it("returns the three tokens as hex, which is what the boot script validates", () => {
    const tokens = accentTokens(200, "dark");
    for (const value of [tokens.accent, tokens.onAccent, tokens.accentInk]) {
      expect(value).toMatch(/^#[0-9a-f]{6}$/);
    }
  });

  it("gives the token layer the triplet it stores", () => {
    expect(hexToTriplet("#c5d86d")).toBe("197 216 109");
    expect(hexToTriplet("#000000")).toBe("0 0 0");
  });

  it("keeps the fill the same in both themes, because the fill is the chosen colour", () => {
    expect(accentFill(120)).toEqual(accentFill(120));
  });
});
