import { describe, expect, it } from "vitest";
import { deriveFolderHue, folderColor, resolveFolderHue } from "./folders";

describe("a folder's colour", () => {
  it("derives the same hue from the same name, inside the wheel", () => {
    expect(deriveFolderHue("Projects")).toBe(deriveFolderHue("Projects"));
    for (const name of ["", "Ideas", "Work/2026", "مشاريع"]) {
      const h = deriveFolderHue(name);
      expect(h).toBeGreaterThanOrEqual(0);
      expect(h).toBeLessThan(360);
    }
  });

  it("never derives a hue that reads as danger or success", () => {
    for (const name of ["Projects", "Work", "Ideas", "Reading list", "مشاريع", "Personal", "Archive", "x", "yy", "zzz"]) {
      const h = deriveFolderHue(name);
      const reserved = (h >= 350 || h <= 22) || (h >= 108 && h <= 148);
      expect(reserved, `${name} -> ${h}`).toBe(false);
    }
  });

  it("prefers the hue the person set, and falls back to the name when there is none", () => {
    expect(resolveFolderHue("Projects", { Projects: 12 })).toBe(12);
    expect(resolveFolderHue("Projects", {})).toBe(deriveFolderHue("Projects"));
    expect(resolveFolderHue("Projects", undefined)).toBe(deriveFolderHue("Projects"));
    // A name the map does not carry keeps its own colour rather than borrowing a neighbour's.
    expect(resolveFolderHue("Ideas", { Projects: 12 })).toBe(deriveFolderHue("Ideas"));
  });

  it("paints from that one value, so the dot, the tab and the node cannot disagree", () => {
    expect(folderColor("Projects", { Projects: 12 })).toBe("hsl(12 62% 52%)");
    expect(folderColor("Projects", {})).toBe(`hsl(${deriveFolderHue("Projects")} 62% 52%)`);
  });
});
