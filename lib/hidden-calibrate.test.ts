import { describe, expect, it } from "vitest";
import { cosine, measureThreshold, CALIBRATION_NEGATIVES, CALIBRATION_POSITIVES } from "./hidden-calibrate";

describe("where the line goes", () => {
  it("sits halfway between the highest pair that must not link and the lowest that must", () => {
    const m = measureThreshold([0.81, 0.86, 0.9], [0.62, 0.7, 0.74]);
    expect(m).not.toBeNull();
    expect(m!.min).toBeCloseTo(0.775, 3);
    expect(m!.margin).toBeCloseTo(0.07, 3);
    expect(m!.overlap).toBe(0);
  });

  it("says so when the model cannot separate the two sets", () => {
    const m = measureThreshold([0.7, 0.8], [0.75, 0.9]);
    expect(m!.margin).toBeLessThanOrEqual(0);
    expect(m!.overlap).toBeGreaterThan(0);
  });

  it("refuses to guess from one set alone", () => {
    expect(measureThreshold([], [0.5])).toBeNull();
    expect(measureThreshold([0.5], [])).toBeNull();
  });
});

describe("cosine of two quantised vectors", () => {
  it("is 1 for the same direction, 0 for orthogonal, and handles a zero vector", () => {
    expect(cosine(new Int8Array([1, 2, 3]), new Int8Array([2, 4, 6]))).toBeCloseTo(1, 5);
    expect(cosine(new Int8Array([1, 0]), new Int8Array([0, 1]))).toBe(0);
    expect(cosine(new Int8Array([0, 0]), new Int8Array([1, 1]))).toBe(0);
  });
});

describe("the pairs themselves", () => {
  it("has both languages and both kinds", () => {
    expect(CALIBRATION_POSITIVES.length).toBeGreaterThanOrEqual(8);
    expect(CALIBRATION_NEGATIVES.length).toBeGreaterThanOrEqual(8);
    expect(CALIBRATION_POSITIVES.some(([a]) => /[\u0600-\u06FF]/.test(a))).toBe(true);
    expect(CALIBRATION_NEGATIVES.some(([a]) => /[\u0600-\u06FF]/.test(a))).toBe(true);
  });
});
