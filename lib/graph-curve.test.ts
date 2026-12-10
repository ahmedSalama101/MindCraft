import { describe, expect, it } from "vitest";
import { CURVE_DEFAULTS, baseBow, boundedBow, bowOf, control, controlAt, distanceToCurve, phaseOf, pointAt, type Pt } from "./graph-curve";

const a: Pt = { x: 0, y: 0 };
const b: Pt = { x: 100, y: 0 };
const lateral = (p: Pt) => Math.abs(p.y); // the edge above runs along x, so y is the distance off the line

/** The largest distance the curve strays from the straight line, sampled finely. */
function maxDeviation(a: Pt, b: Pt, c: Pt, samples = 200): number {
  let worst = 0;
  for (let i = 0; i <= samples; i++) {
    const t = i / samples;
    const q = pointAt(a, b, c, t);
    // distance to the infinite line through a and b
    const dx = b.x - a.x, dy = b.y - a.y;
    const len = Math.hypot(dx, dy) || 1;
    const d = Math.abs((q.x - a.x) * dy - (q.y - a.y) * dx) / len;
    if (d > worst) worst = d;
  }
  return worst;
}

describe("the curve of a hidden link", () => {
  it("starts and ends exactly on the two notes, whatever it does between them", () => {
    const c = control(a, b, [{ x: 50, y: 40 }]);
    expect(pointAt(a, b, c, 0)).toEqual(a);
    expect(pointAt(a, b, c, 1)).toEqual(b);
  });

  it("bows by a small fraction of its own length, and never past the cap", () => {
    expect(baseBow(100)).toBeCloseTo(12, 6);
    const c = control(a, b);
    expect(maxDeviation(a, b, c)).toBeCloseTo(6, 6); // half the bow, i.e. 6% of the edge
    expect(baseBow(10)).toBeCloseTo(2.5, 6); // a short edge takes a short bow, not the 6px floor
    expect(baseBow(1000)).toBe(CURVE_DEFAULTS.maxBow);
    expect(baseBow(10_000)).toBe(CURVE_DEFAULTS.maxBow);
    expect(maxDeviation(a, { x: 10_000, y: 0 }, control(a, { x: 10_000, y: 0 }))).toBeCloseTo(20, 6);
  });

  it("bows the other way rather than pass over a note that sits on one side", () => {
    const near: Pt = { x: 50, y: 20 };
    expect(bowOf(a, b, [near]).side).toBe(-1); // the free side, at the full bow
    const c = control(a, b, [near]);
    expect(distanceToCurve(near, a, b, c).distance).toBeGreaterThanOrEqual(CURVE_DEFAULTS.clearance - 0.001);
  });

  it("gives up bow when both sides are taken, and only as much as it must", () => {
    const both: Pt[] = [{ x: 50, y: 20 }, { x: 50, y: -20 }];
    expect(boundedBow(a, b, both)).toBeCloseTo(8, 6); // (20 - 16) / (2 * 0.5 * 0.5)
    for (const q of both) expect(distanceToCurve(q, a, b, control(a, b, both)).distance).toBeGreaterThanOrEqual(CURVE_DEFAULTS.clearance - 0.001);
  });

  it("draws straight where there is no room on either side", () => {
    const none: Pt[] = [{ x: 50, y: 10 }, { x: 50, y: -10 }];
    expect(boundedBow(a, b, none)).toBe(0);
    expect(control(a, b, none)).toEqual({ x: 50, y: 0 });
  });

  it("ignores notes that are behind the ends or on the far side", () => {
    expect(boundedBow(a, b, [{ x: -20, y: 10 }])).toBe(baseBow(100));
    expect(boundedBow(a, b, [{ x: 50, y: -10 }])).toBe(baseBow(100));
  });

  it("never bows further than it does at rest, at any moment of its life", () => {
    const rest = boundedBow(a, b, []);
    for (let ms = 0; ms <= CURVE_DEFAULTS.period; ms += 250) {
      const c = controlAt(a, b, [], ms, true, 1.2);
      const bow = Math.abs(lateral({ x: 0, y: c.y - 0 }));
      expect(bow).toBeLessThanOrEqual(rest + 1e-9);
      expect(bow).toBeGreaterThanOrEqual(rest * (1 - CURVE_DEFAULTS.wobble) - 1e-9);
    }
  });

  it("keeps the curve and stops the motion when motion is off", () => {
    expect(controlAt(a, b, [], 1234, false, 2.1)).toEqual(control(a, b, []));
    expect(controlAt(a, b, [], 0, false, 2.1)).toEqual(controlAt(a, b, [], 9999, false, 2.1));
  });

  it("answers for the finger on the curve it drew, not on a straight line", () => {
    const c = control(a, b);
    const on = pointAt(a, b, c, 0.5);
    const hit = distanceToCurve(on, a, b, c);
    expect(hit.distance).toBeLessThan(0.01);
    expect(hit.t).toBeCloseTo(0.5, 2);
    const off = distanceToCurve({ x: on.x, y: on.y + 20 }, a, b, c);
    expect(off.distance).toBeCloseTo(20, 0);
    // and a point on the straight line is a miss by the bow's own size, which is what makes the test matter
    expect(distanceToCurve({ x: 50, y: 0 }, a, b, c).distance).toBeCloseTo(6, 1);
  });

  it("gives each pair its own phase, the same one whichever end is named first", () => {
    expect(phaseOf("a", "b")).toBe(phaseOf("b", "a"));
    expect(phaseOf("a", "b")).not.toBe(phaseOf("a", "c"));
  });
});
