import { describe, expect, it } from "vitest";
import { normaliseHex } from "@/components/ui/colour-picker";

/**
 * The hex field accepts what a person types and stores what a colour is. Everything else here is the app's
 * promise that a colour is kept exactly as chosen: a value that is not a colour is ignored, never coerced into
 * a near one, and a value that is a colour is stored in the one form the rest of the app reads.
 */
describe("the hex a person types", () => {
  it("keeps a six-digit colour, in the form the app stores", () => {
    expect(normaliseHex("#8FA9C7")).toBe("#8fa9c7");
    expect(normaliseHex("8fa9c7")).toBe("#8fa9c7");
    expect(normaliseHex("  #ff0000 ")).toBe("#ff0000");
  });

  it("expands a three-digit colour rather than refusing it", () => {
    expect(normaliseHex("#abc")).toBe("#aabbcc");
    expect(normaliseHex("f0a")).toBe("#ff00aa");
  });

  it("ignores what is not a colour instead of guessing at one", () => {
    for (const bad of ["", "#", "nope", "#12345", "#1234567", "rgb(1,2,3)", "#gggggg"]) {
      expect(normaliseHex(bad), bad).toBeNull();
    }
  });
});
