/** The graph's simulation, out of the canvas and into a module.
 *
 *  It used to be a closure inside `Graph.tsx`, which meant the only way to know what it did at 2,000
 *  notes was to watch a phone. The cost was all-pairs repulsion: every node pushed against every other
 *  node every frame, which at 2,000 notes is about two million distance computations before a single
 *  pixel is drawn. That is not a tuning problem, it is the algorithm, so the algorithm lives here where
 *  it can be measured.
 *
 *  Three things changed with it:
 *
 *  - Repulsion comes from a spatial grid. Nodes are bucketed into cells one cutoff wide, and a node only
 *    feels the neighbours in its own cell and the eight around it. Repulsion falls off as 1/d², so at
 *    the cutoff (240 px) it is 1800/240² = 0.03 px per frame, below the damping it competes with; past
 *    that distance the force is not worth the arithmetic. A node also stops after `neighbourLimit`
 *    repellers and `scanLimit` candidates, so a dense cluster cannot turn one frame back into all-pairs.
 *  - The forces are applied to the node being processed rather than to both ends of a pair. With a cap
 *    on how many neighbours a node looks at, "both ends" would depend on iteration order; pushing each
 *    node away from its own nearest neighbours is symmetric in the layout and bounded in cost.
 *  - A step reports its maximum speed, so the caller can stop asking for frames once the layout has
 *    settled instead of animating a still picture forever.
 */
import { linkTargets } from "./links";
import { type Note, findByTitle } from "./notes";

export type GraphNode = { id: string; title: string; x: number; y: number; vx: number; vy: number; deg: number };
export type GraphEdge = [GraphNode, GraphNode];
export type GraphModel = { nodes: GraphNode[]; edges: GraphEdge[] };

export type GraphOptions = {
  /** The repulsion constant: force between two nodes is `repulsion / d²`. */
  repulsion: number;
  /** Beyond this many pixels two nodes do not push each other apart. */
  cutoff: number;
  /** The most repellers one node feels in a frame. */
  neighbourLimit: number;
  /** The most candidates one node looks at in a frame, so a dense cell stays bounded. */
  scanLimit: number;
  springLength: number;
  springStrength: number;
  damping: number;
  centrePull: number;
  /** Below this speed the layout is standing still. */
  settleSpeed: number;
  /** How many still frames in a row count as settled. */
  settleFrames: number;
  /** The most frames one run of the layout may spend. A large graph can jitter just above the settle
   *  speed forever; a picture that is close enough is worth more than a frame budget spent polishing it,
   *  and a drag or a filter change starts the run again. */
  maxFrames: number;
};

export const GRAPH_DEFAULTS: GraphOptions = {
  repulsion: 1800,
  cutoff: 240,
  neighbourLimit: 48,
  scanLimit: 160,
  springLength: 90,
  springStrength: 0.02,
  damping: 0.82,
  centrePull: 0.004,
  settleSpeed: 0.08,
  settleFrames: 4,
  maxFrames: 240,
};

/** Every live note is a node, placed on a circle so the first frame is a ring rather than a pile, and
 *  every `[[link]]` that resolves to another live note is an edge. A note that links to itself is not an
 *  edge: it would pull on nothing and inflate the degree the node's size is drawn from. */
export function buildGraph(notes: Note[]): GraphModel {
  const nodes: GraphNode[] = notes.map((n, i) => {
    const a = (i / Math.max(1, notes.length)) * Math.PI * 2;
    return { id: n.id, title: n.title, x: Math.cos(a) * 80, y: Math.sin(a) * 80, vx: 0, vy: 0, deg: 0 };
  });
  const byId = new Map(nodes.map((n) => [n.id, n]));
  const edges: GraphEdge[] = [];
  for (const n of notes) {
    const from = byId.get(n.id)!;
    for (const target of new Set(linkTargets(n.content))) {
      const to = findByTitle(notes, target);
      if (!to || to.id === n.id) continue;
      const b = byId.get(to.id)!;
      edges.push([from, b]);
      from.deg++;
      b.deg++;
    }
  }
  return { nodes, edges };
}

export type StepStats = {
  /** The fastest node after this step, which is how the caller knows the layout has stopped moving. */
  maxSpeed: number;
  /** Candidate nodes looked at for repulsion, summed over every node. */
  scanned: number;
  /** Repellers actually applied, summed over every node. */
  applied: number;
};

/** The cell index a coordinate falls in. Coordinates are clamped to the grid's own range: the centre
 *  pull keeps a layout within a few hundred pixels of the origin, and clamping is cheaper than growing
 *  the map without a bound. Two nodes beyond the edge of the range would be treated as neighbours, which
 *  is harmless there because the centre pull is already dragging them back. */
const CELL_RANGE = 1024;
const cellIndex = (v: number, size: number) => Math.max(-CELL_RANGE, Math.min(CELL_RANGE - 1, Math.floor(v / size)));
const cellKey = (cx: number, cy: number) => (cx + CELL_RANGE) * (CELL_RANGE * 2) + (cy + CELL_RANGE);

/** One frame. Returns what it cost and how fast the layout is still moving. `pinned` is the node under
 *  the pointer: it takes no forces and does not move, so dragging is not fought by the simulation. */
export function stepSimulation(
  model: GraphModel,
  options: Partial<GraphOptions> = {},
  pinned: GraphNode | null = null,
): StepStats {
  const o = { ...GRAPH_DEFAULTS, ...options };
  const { nodes, edges } = model;
  const size = o.cutoff;
  const cutoff2 = o.cutoff * o.cutoff;

  // One pass to bucket the nodes, then each node reads its own cell and the eight around it.
  const grid = new Map<number, number[]>();
  for (let i = 0; i < nodes.length; i++) {
    const n = nodes[i];
    const key = cellKey(cellIndex(n.x, size), cellIndex(n.y, size));
    const bucket = grid.get(key);
    if (bucket) bucket.push(i);
    else grid.set(key, [i]);
  }

  let scanned = 0;
  let applied = 0;
  for (let i = 0; i < nodes.length; i++) {
    const a = nodes[i];
    a.vx -= a.x * o.centrePull;
    a.vy -= a.y * o.centrePull;
    const cx = cellIndex(a.x, size);
    const cy = cellIndex(a.y, size);
    let felt = 0;
    let local = 0;
    scan: for (let gx = cx - 1; gx <= cx + 1; gx++) {
      for (let gy = cy - 1; gy <= cy + 1; gy++) {
        const bucket = grid.get(cellKey(gx, gy));
        if (!bucket) continue;
        for (const j of bucket) {
          if (j === i) continue;
          if (++local > o.scanLimit) break scan;
          scanned++;
          const b = nodes[j];
          const dx = a.x - b.x;
          const dy = a.y - b.y;
          const d2 = dx * dx + dy * dy;
          if (d2 > cutoff2) continue;
          const d = Math.sqrt(d2 + 0.01);
          const f = o.repulsion / (d2 + 0.01);
          a.vx += (dx / d) * f;
          a.vy += (dy / d) * f;
          applied++;
          if (++felt >= o.neighbourLimit) break scan;
        }
      }
    }
  }

  for (const [a, b] of edges) {
    const dx = b.x - a.x;
    const dy = b.y - a.y;
    const d = Math.sqrt(dx * dx + dy * dy) || 1;
    const f = (d - o.springLength) * o.springStrength;
    a.vx += (dx / d) * f;
    a.vy += (dy / d) * f;
    b.vx -= (dx / d) * f;
    b.vy -= (dy / d) * f;
  }

  let maxSpeed = 0;
  for (const n of nodes) {
    if (n === pinned) continue;
    n.vx *= o.damping;
    n.vy *= o.damping;
    n.x += n.vx;
    n.y += n.vy;
    const speed = Math.hypot(n.vx, n.vy);
    if (speed > maxSpeed) maxSpeed = speed;
  }
  return { maxSpeed, scanned, applied };
}

/** Which nodes get a text label drawn. A label is the expensive part of a frame, and at 2,000 notes most
 *  of them are unreadable anyway: the layout is a hairball long before the text matters. So a small graph
 *  labels everything, and a large one labels the hubs (the nodes whose degree carries the structure), the
 *  node the person is looking at, and nothing else. */
export const LABEL_ALL_UP_TO = 150;
export const LABEL_DEGREE = 3;
export const LABEL_LIMIT = 200;

export function labelledNodes(nodes: readonly GraphNode[], activeId: string | null): Set<string> {
  const out = new Set<string>();
  if (nodes.length <= LABEL_ALL_UP_TO) {
    for (const n of nodes) out.add(n.id);
  } else {
    const hubs = [...nodes].sort((a, b) => b.deg - a.deg).slice(0, LABEL_LIMIT);
    for (const n of hubs) if (n.deg >= LABEL_DEGREE) out.add(n.id);
  }
  if (activeId) out.add(activeId);
  return out;
}
