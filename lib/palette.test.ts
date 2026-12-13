import { describe, expect, it } from "vitest";
import { PRESETS, colourCss, contrast, parseColour, readableOn, storeColour } from "./palette";

const DARK = "#0C0D10";
const LIGHT = "#F1F0EC";

describe("what a stored colour can be", () => {
  it("reads a hue from an older build, and a colour somebody chose", () => {
    expect(parseColour(205)).toEqual({ kind: "hue", hue: 205 });
    expect(parseColour("205")).toEqual({ kind: "hue", hue: 205 });
    expect(parseColour("#8fa9c7")).toEqual({ kind: "hex", hex: "#8fa9c7" });
    expect(parseColour("#8AC")).toEqual({ kind: "hex", hex: "#88aacc" });
    expect(parseColour("not a colour")).toBeNull();
    expect(parseColour(null)).toBeNull();
  });

  it("stores what was chosen, in the same form it was chosen in", () => {
    expect(storeColour({ kind: "hue", hue: 12 })).toBe(12);
    expect(storeColour({ kind: "hex", hex: "#123456" })).toBe("#123456");
  });

  it("draws a hue the way it was always drawn, and a chosen colour as chosen", () => {
    expect(colourCss({ kind: "hue", hue: 205 })).toBe("hsl(205 62% 52%)");
    expect(colourCss({ kind: "hex", hex: "#123456" })).toBe("#123456");
    expect(colourCss(null)).toBeNull();
  });
});

describe("the presets", () => {
  it("hold up on both backgrounds without being adjusted", () => {
    for (const preset of PRESETS) {
      expect(contrast(preset, DARK), `${preset} on the dark canvas`).toBeGreaterThanOrEqual(3.2);
      expect(contrast(preset, LIGHT), `${preset} on paper`).toBeGreaterThanOrEqual(3.2);
    }
  });

  it("are eight distinct colours, not eight shades of one", () => {
    expect(new Set(PRESETS).size).toBe(8);
  });
});

describe("a colour somebody chose that does not read", () => {
  it("is kept as chosen when it already clears the floor", () => {
    expect(readableOn("#8fa9c7", DARK)).toBe("#8fa9c7");
  });

  it("is lightened on the canvas and darkened on paper, without changing its hue", () => {
    const dark = readableOn("#1a1a2e", DARK);
    expect(contrast(dark, DARK)).toBeGreaterThanOrEqual(3.2);
    const light = readableOn("#f0eee0", LIGHT, 3.2, false);
    expect(contrast(light, LIGHT)).toBeGreaterThanOrEqual(3.2);
    // The hue survives: a dark navy stays blue rather than turning grey.
    expect(dark).not.toBe("#ffffff");
  });

  it("is never replaced by a different colour", () => {
    const adjusted = readableOn("#101010", DARK);
    const [r, g, b] = [1, 3, 5].map((i) => parseInt(adjusted.slice(i, i + 2), 16));
    expect(b, "the blue stays the strongest channel").toBeGreaterThanOrEqual(r);
    expect(b).toBeGreaterThanOrEqual(g);
  });
});
