/** The shape of a hidden link's edge: a gentle curve between two notes, and the same curve for the finger.
 *
 *  A hidden link is not a link the person wrote, so it is drawn differently from one: it bows away from the
 *  straight line, it keeps a small continuous life at rest, and it must never look like it connects a
 *  different pair of notes than it does. Three rules follow from that, and all three are geometric:
 *
 *  1. The ends are exact. The curve starts and ends on the two nodes, at any time, whatever it does in
 *     between - so it cannot read as touching a third note.
 *  2. The bow is bounded by its own edge and by its neighbours. It is a small fraction of the edge's length,
 *     and it shrinks further wherever another note sits close to the line, so the curve keeps a clearance
 *     from every other node instead of passing over one.
 *  3. The motion only ever shrinks the bow. The oscillation rides between 82% and 100% of the bounded bow, so
 *     a curve that was clear of every node when it was laid out stays clear at every frame of its life, and
 *     `prefers-reduced-motion` simply stops the clock: same curve, no motion.
 *
 *  The same function that draws the curve answers "is the finger on it", so the thing he taps is the thing he
 *  sees - a curve drawn one way and hit-tested as a straight line would be a control that misses by the width
 *  of the bow.
 *
 *  Everything here is pure and depends on positions and a clock value, never on a canvas, so the numbers in
 *  lib/graph-curve.test.ts are the numbers the graph draws with.
 */

export type Pt = { x: number; y: number };

export type CurveLimits = {
  /** The bow, as a fraction of the edge's length: 0.12 gives a curve that peaks at 6% of the length. */
  bowRatio: number;
  /** A bow smaller than this is invisible at any zoom, and one larger than the cap reads as a stray line. */
  minBow: number;
  maxBow: number;
  /** The gap the curve keeps from any other note it passes, in world units. */
  clearance: number;
  /** How much of the bow the motion gives back at its lowest, 0 to 1: 0.18 means it rides 82% to 100%. */
  wobble: number;
  /** One full breath of the motion, in milliseconds. Long enough to read as life, not as a pulse. */
  period: number;
};

export const CURVE_DEFAULTS: CurveLimits = {
  bowRatio: 0.12,
  minBow: 6,
  maxBow: 40,
  clearance: 16,
  wobble: 0.18,
  period: 7000,
};

const sub = (p: Pt, q: Pt): Pt => ({ x: p.x - q.x, y: p.y - q.y });
const length = (v: Pt) => Math.hypot(v.x, v.y);

/** A stable phase per pair, so two edges side by side do not breathe in unison - which reads as the whole
 *  graph pumping rather than as each line having its own life. FNV-1a over the sorted pair, no state. */
export function phaseOf(a: string, b: string): number {
  const key = a < b ? `${a}\u0000${b}` : `${b}\u0000${a}`;
  let hash = 0x811c9dc5;
  for (let i = 0; i < key.length; i++) {
    hash ^= key.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  return (hash / 0xffffffff) * Math.PI * 2;
}

/** How far the curve may bow away from the straight line, before the neighbours are considered. */
export function baseBow(edge: number, limits: CurveLimits = CURVE_DEFAULTS): number {
  if (!Number.isFinite(edge) || edge <= 0) return 0;
  // The floor is a fraction of the edge too: a 6px bow on a 20px edge would be a hook, not a curve, so a short
  // edge takes a small bow rather than the minimum one. The cap keeps the promise measurable - the curve never
  // strays more than 12.5% of its own length from the straight line, however short the edge is.
  const floor = Math.min(limits.minBow, edge * 0.25);
  return Math.min(limits.maxBow, Math.max(floor, edge * limits.bowRatio));
}

/** The largest bow one side of the line can take and still keep `clearance` from every other note.
 *
 *  A quadratic curve with its control point `d` off the line sits `2t(1-t)d` off it at parameter `t`, so a
 *  note at parameter `tq` and lateral distance `hq` on that side caps the bow at
 *  `(|hq| - clearance) / (2 tq (1 - tq))`. The smallest such cap wins. Notes behind the ends, or on the other
 *  side, cap nothing. A cap below zero means there is no room on that side at all. */
function sideBow(a: Pt, b: Pt, others: readonly Pt[], limits: CurveLimits, side: 1 | -1): number {
  const edge = length(sub(b, a));
  let bow = baseBow(edge, limits);
  if (!bow || !others.length) return bow;
  const ux = (b.x - a.x) / edge;
  const uy = (b.y - a.y) / edge;
  const nx = -uy * side;
  const ny = ux * side;
  for (const q of others) {
    const dx = q.x - a.x;
    const dy = q.y - a.y;
    const tq = (dx * ux + dy * uy) / edge;
    if (tq <= 0.02 || tq >= 0.98) continue; // beside or past an end: not on this curve's stretch
    const lateral = dx * nx + dy * ny;
    if (lateral <= 0) continue; // the other side of the line: this bow never reaches it
    const room = lateral - limits.clearance;
    if (room <= 0) return 0;
    const cap = room / (2 * tq * (1 - tq));
    if (cap < bow) bow = cap;
  }
  return Math.max(0, bow);
}

/** The bow the edge takes, and the side it takes it on.
 *
 *  Either side of the line is a valid curve, so a note sitting on one side is a reason to bow the other way
 *  rather than a reason to draw straight. The freer side wins, which is what keeps most links curved in a
 *  crowded graph instead of collapsing them all to the straight line the app already draws. */
export function bowOf(a: Pt, b: Pt, others: readonly Pt[], limits: CurveLimits = CURVE_DEFAULTS): { bow: number; side: 1 | -1 } {
  const up = sideBow(a, b, others, limits, 1);
  const down = sideBow(a, b, others, limits, -1);
  return down > up ? { bow: down, side: -1 } : { bow: up, side: 1 };
}

/** How far the curve bows away from the straight line, whichever side it takes. */
export function boundedBow(a: Pt, b: Pt, others: readonly Pt[], limits: CurveLimits = CURVE_DEFAULTS): number {
  return bowOf(a, b, others, limits).bow;
}

/** The control point of the curve at rest. */
export function control(a: Pt, b: Pt, others: readonly Pt[] = [], limits: CurveLimits = CURVE_DEFAULTS): Pt {
  const edge = length(sub(b, a));
  const { bow, side } = bowOf(a, b, others, limits);
  if (!bow || !edge) return { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
  const nx = (-(b.y - a.y) / edge) * side;
  const ny = ((b.x - a.x) / edge) * side;
  return { x: (a.x + b.x) / 2 + nx * bow, y: (a.y + b.y) / 2 + ny * bow };
}

/** The control point at a moment of the motion, or the resting one when motion is off.
 *
 *  The factor never exceeds 1, which is the whole safety argument: the resting bow is the largest the curve
 *  ever gets, so the clearance measured at rest holds at every frame. */
export function controlAt(a: Pt, b: Pt, others: readonly Pt[], ms: number, motion: boolean, phase: number, limits: CurveLimits = CURVE_DEFAULTS): Pt {
  if (!motion) return control(a, b, others, limits);
  const breathe = 1 - limits.wobble / 2 - (limits.wobble / 2) * Math.cos((ms / limits.period) * Math.PI * 2 + phase);
  const edge = length(sub(b, a));
  const { bow: rest, side } = bowOf(a, b, others, limits);
  const bow = rest * breathe;
  if (!bow || !edge) return { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
  const nx = (-(b.y - a.y) / edge) * side;
  const ny = ((b.x - a.x) / edge) * side;
  return { x: (a.x + b.x) / 2 + nx * bow, y: (a.y + b.y) / 2 + ny * bow };
}

/** The control point of a curve whose bow and side were decided once, when the layout was built.
 *
 *  The graph moves while the simulation runs, so the bow cannot be recomputed per frame against every other
 *  node. Deciding it once and rebuilding only the control from the current positions keeps the ends exact -
 *  the curve always starts and ends on the two notes as they are drawn - while the clearance was measured
 *  against the layout it was laid out in. */
export function controlWithBow(a: Pt, b: Pt, bow: number, side: 1 | -1): Pt {
  const edge = length(sub(b, a));
  if (!bow || !edge) return { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
  const nx = (-(b.y - a.y) / edge) * side;
  const ny = ((b.x - a.x) / edge) * side;
  return { x: (a.x + b.x) / 2 + nx * bow, y: (a.y + b.y) / 2 + ny * bow };
}

/** The point on the curve at parameter `t`, 0 at the first note and 1 at the second. */
export function pointAt(a: Pt, b: Pt, c: Pt, t: number): Pt {
  const k = 1 - t;
  return {
    x: k * k * a.x + 2 * k * t * c.x + t * t * b.x,
    y: k * k * a.y + 2 * k * t * c.y + t * t * b.y,
  };
}

/** How far a finger is from the curve, and where along it the closest point sits.
 *
 *  Sampled, then refined around the best sample: the curve is gentle and monotone in its bow, so a coarse
 *  pass plus a few halvings lands well inside a fingertip, and it costs a fixed handful of operations on one
 *  edge rather than on every edge on screen. */
export function distanceToCurve(p: Pt, a: Pt, b: Pt, c: Pt, samples = 16): { distance: number; t: number } {
  let bestT = 0;
  let best = Infinity;
  for (let i = 0; i <= samples; i++) {
    const t = i / samples;
    const q = pointAt(a, b, c, t);
    const d = Math.hypot(q.x - p.x, q.y - p.y);
    if (d < best) { best = d; bestT = t; }
  }
  let step = 1 / samples;
  for (let i = 0; i < 4; i++) {
    step /= 2;
    for (const t of [bestT - step, bestT + step]) {
      if (t < 0 || t > 1) continue;
      const q = pointAt(a, b, c, t);
      const d = Math.hypot(q.x - p.x, q.y - p.y);
      if (d < best) { best = d; bestT = t; }
    }
  }
  return { distance: best, t: bestT };
}
