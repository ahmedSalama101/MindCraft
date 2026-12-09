import { describe, expect, it } from "vitest";
import { isTap } from "./tap";

const at = (x: number, y: number) => ({ x, y });

describe("isTap", () => {
  it("is a tap when the finger stays where it went down", () => {
    expect(isTap(at(100, 200), at(100, 200))).toBe(true);
  });

  it("is still a tap when the finger slides a few pixels", () => {
    expect(isTap(at(100, 200), at(103, 205))).toBe(true);
  });

  it("is not a tap when the pointer drags the note", () => {
    expect(isTap(at(100, 200), at(100, 320))).toBe(false);
    expect(isTap(at(100, 200), at(240, 200))).toBe(false);
  });

  it("counts a movement of exactly the slop as a tap", () => {
    expect(isTap(at(100, 200), at(110, 200))).toBe(true);
    expect(isTap(at(100, 200), at(111, 200))).toBe(false);
  });

  it("takes the slop it is given", () => {
    expect(isTap(at(100, 200), at(100, 230), 40)).toBe(true);
    expect(isTap(at(100, 200), at(100, 230), 20)).toBe(false);
  });
});
