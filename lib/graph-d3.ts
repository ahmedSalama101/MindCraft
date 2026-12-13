/** A second solver, written to d3-force's own arithmetic rather than to ours.
 *
 *  Why it exists: the person's target is Obsidian's graph, and Obsidian's graph is a d3-style force layout.
 *  Our solver keeps the same cooling schedule but not the same forces - it pushes with `repulsion / d²`
 *  inside a hard cutoff, springs at 0.02 with no bias, and damps at 0.82 per frame. d3 pushes with
 *  `strength * alpha / d` (so the force falls off with distance, not with its square), springs with a bias
 *  towards the lower-degree end and a strength of 1/min(degree), and damps at 0.4 per frame. Those are
 *  different pictures, and no amount of tuning the first one's constants makes it the second one.
 *
 *  Read from d3-force 3.0.0's source (src/simulation.js, src/manyBody.js, src/link.js, src/x.js), not
 *  remembered: charge strength -30, distanceMin 1, distanceMax Infinity, theta 0.9; link distance 30,
 *  strength 1/min(count(source), count(target)), iterations 1; forceX/forceY strength 0.1; velocity
 *  multiplied by 1 - velocityDecay (0.4) each tick; alpha += (alphaTarget - alpha) * alphaDecay.
 *
 *  One deviation, deliberate and named: d3 approximates the charge force with a Barnes-Hut quadtree
 *  (theta 0.9), and this sums every ordered pair exactly. That makes it the reference d3 is approximating,
 *  which is the right thing to measure against, and it is too slow to ship - so a shipped version needs
 *  either the quadtree or the grid window our other solver uses, and that choice changes the far field.
 */
import { type GraphModel, type GraphNode, type GraphOptions, type StepStats } from "./graph";

export type D3GraphOptions = {
  /** forceManyBody's strength. Negative repels. */
  charge: number;
  distanceMin: number;
  distanceMax: number;
  linkDistance: number;
  /** null means d3's default: 1 / min(degree of the two ends). */
  linkStrength: number | null;
  linkIterations: number;
  /** forceX/forceY strength towards the origin. d3 has no centring force by default; Obsidian's graph does. */
  centreStrength: number;
  /** d3's velocityDecay: velocity is multiplied by (1 - this) every tick. */
  velocityDecay: number;
  alphaDecay: number;
  alphaMin: number;
  alphaTarget: number;
  /** Not a d3 option. d3 has no speed ceiling; ours exists because a first frame of 2,000 nodes in one place
   *  launches them. Infinity here keeps the comparison honest. */
  speedLimit: number;
};

export const D3_DEFAULTS: D3GraphOptions = {
  charge: -30,
  distanceMin: 1,
  distanceMax: Infinity,
  linkDistance: 30,
  linkStrength: null,
  linkIterations: 1,
  centreStrength: 0.1,
  velocityDecay: 0.6,
  alphaDecay: 1 - Math.pow(0.001, 1 / 300),
  alphaMin: 0.001,
  alphaTarget: 0,
  speedLimit: Infinity,
};

/** d3's shape, in our pixels.
 *
 *  d3's numbers are unitless: a link is 30 units and the charge is -30. Our canvas draws in pixels, where the
 *  tuned link is 90. Running d3's constants in a pixel canvas gives a picture a third of the size it should be,
 *  and scaling the renderer would move the drag maths and the cached positions with it. Scaling the
 *  constants is the smaller change, and it is exact rather than approximate: multiply every length by k and
 *  the charge by k squared, and every force in d3 - the spring, which is linear in length, and the charge,
 *  which falls off as 1/d - scales by the same k, so the trajectory is d3's trajectory with the ruler moved.
 *  k is 3 here, which is 90 / 30: our tuned link distance over d3's. */
export const D3_PIXEL: D3GraphOptions = { ...D3_DEFAULTS, charge: -270, distanceMin: 3, linkDistance: 90 };

/** The graph settings, read as d3's numbers. The sliders keep their meaning across the switch, so flipping it
 *  compares two solvers on the same intent instead of on two different sets of numbers: the link slider is
 *  already a link distance in pixels, the repel slider is the charge (1800 tuned here is -270 in d3's pixel
 *  units, hence the factor), and the centre slider is the centring strength (0.004 here is 0.1 there). */
export function d3OptionsFrom(o: Partial<GraphOptions>): Partial<D3GraphOptions> {
  const out: Partial<D3GraphOptions> = { ...D3_PIXEL };
  if (o.repulsion !== undefined) out.charge = -o.repulsion * (270 / 1800);
  if (o.springLength !== undefined) out.linkDistance = o.springLength;
  if (o.centrePull !== undefined) out.centreStrength = o.centrePull * (0.1 / 0.004);
  return out;
}

/** One d3 tick: cool, apply the forces, then move. */
export function stepD3(model: GraphModel, options: Partial<D3GraphOptions> = {}, pinned: GraphNode | null = null): StepStats {
  const o = { ...D3_DEFAULTS, ...options };
  const { nodes, edges } = model;
  const alpha = (model.alpha ?? 1) + (o.alphaTarget - (model.alpha ?? 1)) * o.alphaDecay;
  model.alpha = alpha;

  const degree = new Map<GraphNode, number>();
  for (const [a, b] of edges) {
    degree.set(a, (degree.get(a) ?? 0) + 1);
    degree.set(b, (degree.get(b) ?? 0) + 1);
  }

  const min2 = o.distanceMin * o.distanceMin;
  const max2 = o.distanceMax * o.distanceMax;
  let scanned = 0;
  let applied = 0;

  // Charge, every ordered pair, exactly as d3's leaf case computes it.
  for (const a of nodes) {
    if (a === pinned) continue;
    for (const b of nodes) {
      if (b === a) continue;
      scanned++;
      const dx = b.x - a.x;
      const dy = b.y - a.y;
      let l = dx * dx + dy * dy;
      if (l === 0) {
        // d3 jiggles coincident nodes apart rather than dividing by zero.
        a.vx += (Math.random() - 0.5) * 1e-6;
        a.vy += (Math.random() - 0.5) * 1e-6;
        continue;
      }
      if (l > max2) continue;
      if (l < min2) l = o.distanceMin * Math.sqrt(l);
      const w = (o.charge * alpha) / l;
      a.vx += dx * w;
      a.vy += dy * w;
      applied++;
    }
  }

  // Springs, with d3's bias towards the lower-degree end and its 1/min(degree) strength.
  for (let k = 0; k < o.linkIterations; k++) {
    for (const [a, b] of edges) {
      const ca = degree.get(a) ?? 1;
      const cb = degree.get(b) ?? 1;
      const strength = o.linkStrength ?? 1 / Math.min(ca, cb);
      let x = b.x + b.vx - a.x - a.vx;
      let y = b.y + b.vy - a.y - a.vy;
      if (x === 0) x = (Math.random() - 0.5) * 1e-6;
      if (y === 0) y = (Math.random() - 0.5) * 1e-6;
      const l = Math.sqrt(x * x + y * y);
      const k2 = ((l - o.linkDistance) / l) * alpha * strength;
      x *= k2;
      y *= k2;
      const bias = ca / (ca + cb);
      if (b !== pinned) { b.vx -= x * bias; b.vy -= y * bias; }
      if (a !== pinned) { a.vx += x * (1 - bias); a.vy += y * (1 - bias); }
    }
  }

  // Centring, d3's forceX/forceY shape.
  for (const n of nodes) {
    if (n === pinned) continue;
    n.vx -= n.x * o.centreStrength * alpha;
    n.vy -= n.y * o.centreStrength * alpha;
  }

  let maxSpeed = 0;
  let total = 0;
  let counted = 0;
  const keep = 1 - o.velocityDecay;
  for (const n of nodes) {
    if (n === pinned) continue;
    n.vx *= keep;
    n.vy *= keep;
    let speed = Math.hypot(n.vx, n.vy);
    if (speed > o.speedLimit) {
      const s = o.speedLimit / speed;
      n.vx *= s;
      n.vy *= s;
      speed = o.speedLimit;
    }
    n.x += n.vx;
    n.y += n.vy;
    if (speed > maxSpeed) maxSpeed = speed;
    total += speed;
    counted++;
  }
  return { maxSpeed, meanSpeed: counted ? total / counted : 0, scanned, applied };
}
