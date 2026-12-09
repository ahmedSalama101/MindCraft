import { describe, expect, it } from "vitest";
import { clampX, lineBoxes, nearestLine, type LineBox } from "./caret-line";

const line = (top: number, bottom: number, left = 10, right = 200): LineBox => ({ top, bottom, left, right });

describe("nearestLine", () => {
  const lines = [line(100, 120), line(130, 150), line(160, 180)];

  it("answers nothing for a block that draws no lines", () => {
    expect(nearestLine([], 140)).toBe(-1);
  });

  it("gives a height inside a line that line", () => {
    expect(nearestLine(lines, 111)).toBe(0);
    expect(nearestLine(lines, 145)).toBe(1);
  });

  it("gives a height above the block its first line and a height below it the last", () => {
    expect(nearestLine(lines, 40)).toBe(0);
    expect(nearestLine(lines, 400)).toBe(2);
  });

  it("gives a height between two lines the nearer of them", () => {
    expect(nearestLine(lines, 124)).toBe(0);
    expect(nearestLine(lines, 127)).toBe(1);
  });

  it("gives a tie to the earlier line", () => {
    expect(nearestLine(lines, 125)).toBe(0);
  });

  it("gives a single line every height", () => {
    const one = [line(100, 120)];
    expect(nearestLine(one, 0)).toBe(0);
    expect(nearestLine(one, 999)).toBe(0);
  });
});

describe("clampX", () => {
  it("keeps a position that is on the line", () => {
    expect(clampX(80, line(100, 120))).toBe(80);
  });

  it("brings a position outside the line back onto it", () => {
    expect(clampX(0, line(100, 120))).toBe(11);
    expect(clampX(900, line(100, 120))).toBe(199);
  });

  it("stays on a line drawn with no width", () => {
    expect(clampX(10, line(100, 120, 50, 50))).toBe(51);
  });
});

describe("lineBoxes", () => {
  const box = (top: number, bottom: number, left = 10, right = 200): LineBox => ({ top, bottom, left, right });

  it("drops the block's own box, which spans every line", () => {
    expect(lineBoxes([box(0, 60), box(3, 26), box(30, 53)], 44)).toEqual([box(3, 26), box(30, 53)]);
  });

  it("draws one line from the boxes of its runs", () => {
    expect(lineBoxes([box(3, 26, 10, 100), box(3, 26, 104, 200)], 44)).toEqual([box(3, 26, 10, 200)]);
  });

  it("answers nothing when every box is too tall to be a line", () => {
    expect(lineBoxes([box(0, 60)], 44)).toEqual([]);
  });

  it("puts the lines in order from the top", () => {
    expect(lineBoxes([box(30, 53), box(3, 26)], 44).map((l) => l.top)).toEqual([3, 30]);
  });
});
