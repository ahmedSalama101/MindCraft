import { describe, expect, it } from "vitest";
import {
  BRAND,
  BRAND_HUE,
  accentFill,
  accentTokens,
  contrast,
  hexToTriplet,
  hslToRgb,
  luminance,
  perceptualChroma,
  perceptualLightness,
  toHex,
} from "./accent";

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

  it("builds a fill from a hue the way the wheel does", () => {
    // hslToRgb is the one conversion the wheel is built on, so it is checked against known points rather
    // than against itself: 0 is red, 120 is green, 240 is blue, and zero saturation is a grey.
    expect(toHex(hslToRgb(0, 100, 50))).toBe("#ff0000");
    expect(toHex(hslToRgb(120, 100, 50))).toBe("#00ff00");
    expect(toHex(hslToRgb(240, 100, 50))).toBe("#0000ff");
    expect(toHex(hslToRgb(200, 0, 50))).toBe("#808080");
  });
});

describe("the accent tokens", () => {
  /** Every hue the slider can produce, and every half degree between, because the record accepts any number
   *  from 0 to 360 and a restored backup may hold one the slider would not. */
  const sweep: number[] = [];
  for (let h = 0; h <= 360; h += 0.5) sweep.push(h);
  const rgb = (hex: string) => ({ r: parseInt(hex.slice(1, 3), 16), g: parseInt(hex.slice(3, 5), 16), b: parseInt(hex.slice(5, 7), 16) });
  const PAGE = { dark: { r: 12, g: 13, b: 16 }, light: { r: 241, g: 240, b: 236 } };

  it("reproduces the brand colour at the brand's own hue, exactly, in both themes", () => {
    // The whole point of the wheel: the colour the app ships has to be a colour its own picker can produce.
    expect(accentTokens(BRAND_HUE, "dark").accent).toBe(toHex(BRAND));
    expect(accentTokens(BRAND_HUE, "light").accent).toBe(toHex(BRAND));
  });

  it("keeps every hue at or under the brand's own chroma", () => {
    // The rule that stops one band of the wheel shouting louder than the product's own colour.
    const ceiling = perceptualChroma(BRAND) + 1e-6;
    const failures: string[] = [];
    for (const hue of sweep) {
      const c = perceptualChroma(accentFill(hue));
      if (c > ceiling) failures.push(`${hue}: ${c.toFixed(4)} > ${ceiling.toFixed(4)}`);
    }
    expect(failures).toEqual([]);
  });

  it("keeps every fill under the perceptual lightness ceiling", () => {
    // HSL lightness is not perceptual: at the brand's lightness a yellow-green glows. The ceiling is what
    // keeps the yellow band from reading as a warning colour.
    const failures: string[] = [];
    for (const hue of sweep) {
      const l = perceptualLightness(accentFill(hue));
      if (l > 0.8 + 1e-6) failures.push(`${hue}: ${l.toFixed(4)}`);
    }
    expect(failures).toEqual([]);
  });

  it("gives up saturation on the far side of the wheel, and keeps it at the brand", () => {
    // Red and amber are the hues people pick when they are not picking the brand colour; they have to come
    // out dusty rather than neon.
    expect(perceptualChroma(accentFill(40))).toBeLessThan(perceptualChroma(accentFill(BRAND_HUE)) * 0.7);
    expect(perceptualChroma(accentFill(180))).toBeLessThan(perceptualChroma(accentFill(BRAND_HUE)));
  });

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

  it("keeps the hue as text at 5:1 or better against the page for every hue, in both themes", () => {
    // 5, not 4.5: a walk that stops at the first step clearing 4.5 lands at 4.501 for some hues and 4.9 for
    // others, which makes readability a function of the colour someone happened to pick. The floor is the
    // design's, so it has margin.
    const failures: string[] = [];
    for (const theme of ["dark", "light"] as const) {
      for (const hue of sweep) {
        const { ratios } = accentTokens(hue, theme);
        if (ratios.accentInk < 5) failures.push(`${theme} ${hue}: ${ratios.accentInk.toFixed(2)}`);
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

  it("holds white on the blue and the purple by deepening the fill, never by flipping the text", () => {
    // A filled primary button on a blue or a purple carries white in this family. The purple used to land at
    // 4.29 with white, which is under AA; it is deepened rather than switched to dark text, because two
    // controls in the same row with different text colours is a worse bug than a slightly deeper purple.
    for (const hue of [227.3, 280]) {
      const t = accentTokens(hue, "dark");
      expect(t.onAccent, `hue ${hue}`).toBe("#ffffff");
      expect(t.ratios.onAccent, `hue ${hue}`).toBeGreaterThanOrEqual(4.5);
    }
    // And the light end of the wheel keeps dark text, which is what reaches 4.5:1 there.
    for (const hue of [40, 70, 120]) {
      expect(accentTokens(hue, "dark").onAccent, `hue ${hue}`).toBe("#13151a");
    }
  });

  it("takes the fill from the hue, so the swatch is the colour that was chosen", () => {
    // The same fill in both themes: the fill is the chosen colour, not a theme colour.
    expect(accentTokens(200, "dark").accent).toBe(accentTokens(200, "light").accent);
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
    expect(hexToTriplet("#2f5bff")).toBe("47 91 255");
    expect(hexToTriplet("#000000")).toBe("0 0 0");
  });
});
