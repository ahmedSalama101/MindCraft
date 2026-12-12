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

export type GraphNode = {
  id: string;
  title: string;
  x: number;
  y: number;
  vx: number;
  vy: number;
  deg: number;
  /** The idle drift offset, in graph units. Purely cosmetic: the drawing reads it and the simulation never
   *  does, so a node's real position stays x/y and a drag picks up exactly what the finger is on. */
  ox?: number;
  oy?: number;
};
export type GraphEdge = [GraphNode, GraphNode];
export type GraphModel = {
  nodes: GraphNode[];
  edges: GraphEdge[];
  /** How hot the layout is. 1 is a fresh layout; it decays to `alphaMin` and the caller sets it back to 1
   *  when something that should move the picture happens (a drag, a new set of notes, a filter change). */
  alpha?: number;
};

/** Puts the heat back into a layout that has cooled. */
export function reheat(model: GraphModel): void {
  model.alpha = 1;
}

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
  /** The fastest a node may move in one frame. Without a ceiling a pile of 2,000 nodes on the first
   *  frame of a notebook computes a repulsion that launches them, and the layout then oscillates for
   *  hundreds of frames instead of finding a place. */
  speedLimit: number;
  /** How fast the layout cools: every frame the forces are multiplied by a factor that decays towards
   *  `alphaMin`. This is what makes a large graph stop: the repulsion between 48 neighbours at close
   *  range is far stronger than any spring, so with a constant force the picture oscillates forever and
   *  never reports itself settled. Cooling is the standard answer (d3-force does the same) and it is
   *  reset whenever something the person did should move the layout again. */
  alphaDecay: number;
  alphaMin: number;
  /** Which solver moves the layout: ours, or d3's arithmetic (lib/graph-d3.ts). The switch exists so the two
   *  pictures can be compared on the same notebook. The numbers in this type mean the same thing to both
   *  where they can - the link slider is a link distance in pixels, the repel slider is the charge, the
   *  centre slider is the centring strength - and `d3OptionsFrom` carries the conversion. */
  solver: "ours" | "d3";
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
  settleSpeed: 0.3,
  settleFrames: 6,
  speedLimit: 12,
  // The cooling schedule is d3-force's own, read from its source rather than guessed: alphaDecay is
  // 1 - 0.001^(1/300), so the layout fades over about three hundred ticks instead of being cut off the
  // moment its average speed crosses a threshold. That cut is the difference between a picture that settles
  // and one that stops, and it is the one thing about this layout that can be compared to a d3 graph
  // without knowing the other side's forces.
  alphaDecay: 0.978,
  alphaMin: 0.001,
  maxFrames: 360,
  // The switch starts on the solver the graph has always used. Nothing changes under him until he flips it.
  solver: "ours",
};

/** The widest the starting ring may get. Measured, not guessed: a seed ring of 1,200px does not settle at
 *  2,000 notes or at 5,000 - the layout spends its whole frame budget still drifting - while 894 does at
 *  both, and at 10,000. 900 is that number rounded up, and the ring stops there. */
export const RING_RADIUS_MAX = 900;
/** The size at which the ring starts to widen: 150 notes is the size the picture was tuned against, and the
 *  size a graph is labelled in full up to. At or below it the ring is the 80px it has always been. */
export const DENSITY_FROM = 150;

/** The radius a graph of this size starts on.
 *
 *  A fixed 80px ring is a different picture at every size: ten notes fill the view, and two thousand start
 *  in a pile whose middle is a solid block of lines, then spend the frame budget pushing out of it. From
 *  150 notes up the ring grows with the square root of the count, which keeps the area around each node
 *  roughly constant as the notebook fills up, and stops at the radius that is known to settle.
 *
 *  The repulsion is deliberately NOT scaled with it. Doubling it for a large graph left the layout unable
 *  to settle inside its frame budget at 2,000 notes (mean speed 0.44 against a settle speed of 0.3 at the
 *  240th frame), and a picture that never stops moving is worse than one that is a little tighter. The
 *  wider ring alone takes the spread at 2,000 notes from 191px to 680px and still settles.
 */
export function ringRadiusFor(count: number): number {
  const n = Math.max(1, count);
  if (n <= DENSITY_FROM) return 80;
  return Math.min(RING_RADIUS_MAX, 20 * Math.sqrt(n));
}

/** Every live note is a node, placed on a circle so the first frame is a ring rather than a pile, and
 *  every `[[link]]` that resolves to another live note is an edge. A note that links to itself is not an
 *  edge: it would pull on nothing and inflate the degree the node's size is drawn from. */
export function buildGraph(notes: Note[]): GraphModel {
  const ringRadius = ringRadiusFor(notes.length);
  const nodes: GraphNode[] = notes.map((n, i) => {
    const a = (i / Math.max(1, notes.length)) * Math.PI * 2;
    return { id: n.id, title: n.title, x: Math.cos(a) * ringRadius, y: Math.sin(a) * ringRadius, vx: 0, vy: 0, deg: 0 };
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
  /** The fastest node after this step. */
  maxSpeed: number;
  /** The average node's speed after this step, which is what "the picture has stopped moving" means:
   *  one hot node in a corner is not a layout that is still travelling. */
  meanSpeed: number;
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
  const alpha = Math.max(o.alphaMin, (model.alpha ?? 1) * o.alphaDecay);
  model.alpha = alpha;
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
    // The node under the pointer takes no forces at all, not just no movement: forces it never spends
    // would still be in its velocity when the drag ends, and the node would shoot off the moment it was
    // released.
    if (a === pinned) continue;
    a.vx -= a.x * o.centrePull * alpha;
    a.vy -= a.y * o.centrePull * alpha;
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
          const f = (o.repulsion / (d2 + 0.01)) * alpha;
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
    const f = (d - o.springLength) * o.springStrength * alpha;
    if (a !== pinned) { a.vx += (dx / d) * f; a.vy += (dy / d) * f; }
    if (b !== pinned) { b.vx -= (dx / d) * f; b.vy -= (dy / d) * f; }
  }

  let maxSpeed = 0;
  let total = 0;
  let counted = 0;
  for (const n of nodes) {
    if (n === pinned) continue;
    n.vx *= o.damping;
    n.vy *= o.damping;
    let speed = Math.hypot(n.vx, n.vy);
    if (speed > o.speedLimit) {
      const k = o.speedLimit / speed;
      n.vx *= k;
      n.vy *= k;
      speed = o.speedLimit;
    }
    n.x += n.vx;
    n.y += n.vy;
    // Nothing is laid out beyond the world the view can reach: a node out there is a note that is drawn off
    // the picture and cannot be found again.
    if (n.x > WORLD_LIMIT || n.x < -WORLD_LIMIT) { n.x = clamp(n.x, -WORLD_LIMIT, WORLD_LIMIT); n.vx = 0; }
    if (n.y > WORLD_LIMIT || n.y < -WORLD_LIMIT) { n.y = clamp(n.y, -WORLD_LIMIT, WORLD_LIMIT); n.vy = 0; }
    if (speed > maxSpeed) maxSpeed = speed;
    total += speed;
    counted++;
  }
  return { maxSpeed, meanSpeed: counted ? total / counted : 0, scanned, applied };
}

/** The names a picture carries at one zoom: a few important ones when labels first appear, more as the person
 *  zooms in, and everything once the notes are far enough apart to read.
 *
 *  Labelling every note as soon as the threshold is crossed is what made his graph "full of words for nothing
 *  and completely unreadable": 58 notes meant 58 names. In the reference a name has to earn its place - the
 *  hubs are named first and a leaf is named only when the zoom has opened the picture up - and the names fade
 *  in rather than switching on.
 */
export function labelsAtZoom(
  nodes: readonly GraphNode[],
  zoom: number,
  labelZoom: number,
  activeId: string | null,
): { ids: Set<string>; alpha: number } {
  const ids = new Set<string>();
  const level = labelZoom > 0 ? zoom / labelZoom : 1;
  if (level < 1) return { ids, alpha: 0 };
  // How important a note has to be to be named, and how many names the picture may hold at this zoom.
  const minDegree = Math.max(1, Math.round(LABEL_DEGREE_AT / level));
  const cap = Math.max(3, Math.round(LABEL_NAMES_AT * level * level));
  const ranked = [...nodes].sort((a, b) => b.deg - a.deg);
  for (const n of ranked) {
    if (ids.size >= cap) break;
    if (n.deg >= minDegree) ids.add(n.id);
  }
  // The note he is in is always named, whatever the crowd.
  if (activeId && nodes.some((n) => n.id === activeId)) ids.add(activeId);
  // Fade in over the first stretch above the threshold, so crossing it is not a switch being thrown.
  const alpha = Math.max(0, Math.min(1, (level - 1) / LABEL_FADE));
  return { ids, alpha };
}

/** The degree a note needs to be named where labels first appear, and the names a picture holds there. */
export const LABEL_DEGREE_AT = 6;
export const LABEL_NAMES_AT = 5;
/** How far above the threshold the names take to reach full strength, as a multiple of it. */
export const LABEL_FADE = 0.6;

/** A label, where it would be drawn: the text's centre and the box it covers. */
export type LabelCandidate = { id: string; x: number; y: number; w: number; h: number };

/** Which labels can be drawn where they are without two of them touching, and without one covering a dot.
 *
 *  Two labels on top of each other read as neither, and a label over a dot hides the thing it names: in the
 *  reference nothing overlaps, and every word it draws is legible. The order of `candidates` is the rule for
 *  who gives way, so the caller passes the hubs and the open note first and a leaf last.
 */
export function labelsThatFit(
  candidates: readonly LabelCandidate[],
  dots: readonly { id?: string; x: number; y: number; r: number }[],
  gap = 2,
): Set<string> {
  const taken: LabelCandidate[] = [];
  const out = new Set<string>();
  for (const c of candidates) {
    const left = c.x - c.w / 2, top = c.y - c.h / 2, right = left + c.w, bottom = top + c.h;
    let clear = true;
    for (const t of taken) {
      const tl = t.x - t.w / 2, tt = t.y - t.h / 2;
      if (left < tl + t.w + gap && right + gap > tl && top < tt + t.h + gap && bottom + gap > tt) { clear = false; break; }
    }
    if (clear) {
      for (const d of dots) {
        // Its own dot is where the label belongs, so it is not an obstacle: the label hangs under it by
        // design, and counting it would drop every label at any zoom where the two nearly touch.
        if (d.id === c.id) continue;
        // The nearest point of the box to the dot's centre, so the test is a box against a circle and not a
        // box against a box: a label may sit beside a dot, not on it.
        if (Math.abs(d.x - c.x) > c.w / 2 + d.r + gap || Math.abs(d.y - c.y) > c.h / 2 + d.r + gap) continue;
        const nx = Math.max(left, Math.min(d.x, right));
        const ny = Math.max(top, Math.min(d.y, bottom));
        if (Math.hypot(nx - d.x, ny - d.y) < d.r + gap) { clear = false; break; }
      }
    }
    if (clear) { taken.push(c); out.add(c.id); }
  }
  return out;
}

/** Where the nodes ended up last time.
 *
 *  The graph is unmounted whenever the person leaves the tab, so without this every return rebuilt the
 *  ring from the notes and settled it again: the picture you left was never the picture you came back
 *  to. One cache, keyed by the graph itself, is enough - there is one graph.
 */
type CachedLayout = { key: string; positions: Map<string, { x: number; y: number }> };
let cachedLayout: CachedLayout | null = null;

/** A cheap, stable signature of the graph: which notes are in it and which of them are linked. Anything
 *  that changes the layout's answer changes the signature, and the cached positions are not used. */
export function layoutKey(model: GraphModel): string {
  let hash = 2166136261;
  const mix = (v: number) => {
    hash ^= v;
    hash = Math.imul(hash, 16777619);
  };
  const ids = model.nodes.map((n) => n.id).sort();
  for (const id of ids) {
    for (let i = 0; i < id.length; i++) mix(id.charCodeAt(i));
    mix(0);
  }
  for (const [a, b] of model.edges) {
    for (let i = 0; i < a.id.length; i++) mix(a.id.charCodeAt(i));
    mix(0);
    for (let i = 0; i < b.id.length; i++) mix(b.id.charCodeAt(i));
    mix(0);
  }
  return `${model.nodes.length}:${model.edges.length}:${hash >>> 0}`;
}

/** Remembers where every node is, for the next mount. */
export function cacheLayout(model: GraphModel): void {
  cachedLayout = { key: layoutKey(model), positions: new Map(model.nodes.map((n) => [n.id, { x: n.x, y: n.y }])) };
}

/** Puts the last layout back when this is the same graph. Returns true when every node came back, which
 *  means the picture is already settled and the caller can draw it once instead of simulating it again. */
export function restoreLayout(model: GraphModel): boolean {
  const cached = cachedLayout;
  if (!cached || cached.key !== layoutKey(model)) return false;
  let restored = 0;
  for (const n of model.nodes) {
    const p = cached.positions.get(n.id);
    if (!p) continue;
    n.x = p.x;
    n.y = p.y;
    n.vx = 0;
    n.vy = 0;
    restored++;
  }
  model.alpha = 0;
  return restored === model.nodes.length;
}

/** For tests and for a device that is starting over. */
export function forgetLayout(): void {
  cachedLayout = null;
}

/** The notes within `depth` links of one note, or the whole model when there is no root or no depth.
 *
 *  A global graph at 2,000 notes is a hairball: everything is connected to everything through one or two
 *  notes, so the picture stops saying anything. The local view is the one that answers "what is around
 *  this note", and it is also an order of magnitude cheaper to lay out.
 *
 *  The walk is undirected - a note that links here is as much a neighbour as one this note links to - and
 *  it shares the node objects with the full model, so a node that was already on screen stays where it
 *  was instead of jumping when the depth changes.
 */
export function localGraph(model: GraphModel, rootId: string | null, depth: number): GraphModel {
  if (!rootId || depth <= 0) return model;
  const byId = new Map(model.nodes.map((n) => [n.id, n]));
  if (!byId.has(rootId)) return model;
  const neighbours = new Map<string, string[]>();
  const link = (from: string, to: string) => {
    const list = neighbours.get(from);
    if (list) list.push(to);
    else neighbours.set(from, [to]);
  };
  for (const [a, b] of model.edges) {
    link(a.id, b.id);
    link(b.id, a.id);
  }
  const seen = new Set<string>([rootId]);
  let frontier = [rootId];
  for (let step = 0; step < depth && frontier.length; step++) {
    const next: string[] = [];
    for (const id of frontier) {
      for (const other of neighbours.get(id) ?? []) {
        if (seen.has(other)) continue;
        seen.add(other);
        next.push(other);
      }
    }
    frontier = next;
  }
  // The subset is a copy, not a window onto the full layout. It used to share the node objects, and since
  // a drag simulates the model it is handed, moving a node in the local view moved it in the full layout
  // too: every depth change left the whole picture a little further from where it had settled. The copies
  // are what makes "depth 1, then All" return the layout you left.
  const copy = new Map<string, GraphNode>();
  for (const n of model.nodes) if (seen.has(n.id)) copy.set(n.id, { ...n });
  return {
    nodes: [...copy.values()],
    edges: model.edges
      .filter(([a, b]) => seen.has(a.id) && seen.has(b.id))
      .map(([a, b]) => [copy.get(a.id)!, copy.get(b.id)!] as GraphEdge),
    // A subset is drawn where the full layout put it: switching depth is a different picture of the same
    // positions, not a reason to move anything. Heat 0 says exactly that, so the view draws once.
    alpha: 0,
  };
}

/** Where the canvas is looking: a scale and a translation, both in screen pixels from the centre.
 *  `screen = centre + pan + world * zoom`, which is the whole of the transform the canvas applies. */
export type GraphView = { zoom: number; panX: number; panY: number };

export const ZOOM_MIN = 0.2;
export const ZOOM_MAX = 3;
/** The floor a *fit* may go to, which is not the floor a pinch may.
 *
 *  Fitting is the promise that everything comes back into the picture, and a layout can legitimately be
 *  wider than a phone at the interaction floor: a note with two hundred links spreads the ring it sits in,
 *  and at zoom 0.2 a 390px canvas shows 1,950px of world. A fit clamped to that floor would answer "here is
 *  everything" while drawing a third of it. So the fit may go lower - far enough to hold the whole of
 *  WORLD_LIMIT across a phone, 390 / (2 * 20,000) - and a pinch still stops at ZOOM_MIN, because a person
 *  zooming out by hand wants to stop somewhere readable. */
export const FIT_ZOOM_MIN = 0.005;
/** The furthest a node may be laid out from the origin, in world pixels. The centre pull keeps a real layout
 *  within a few hundred pixels; this is the guard that makes "a node somewhere the view cannot reach" a
 *  thing that cannot happen at all, whatever the forces do. */
export const WORLD_LIMIT = 20_000;
export const VIEW_DEFAULTS: GraphView = { zoom: 1, panX: 0, panY: 0 };

const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v));

/** Zoom about a point given relative to the centre of the canvas, so the note under the fingers stays
 *  under the fingers instead of sliding away as the scale changes. */
export function zoomAt(view: GraphView, factor: number, at: { x: number; y: number }): GraphView {
  const zoom = clamp(view.zoom * factor, ZOOM_MIN, ZOOM_MAX);
  const k = zoom / view.zoom;
  return { zoom, panX: at.x - (at.x - view.panX) * k, panY: at.y - (at.y - view.panY) * k };
}

/** The view that fits every node in the canvas, with a margin so a node's circle and label are not cut
 *  off at the edge. */
/** How much room a node needs around its centre on screen: the biggest dot, and the label under it. */
export const LABEL_BAND = 34;

/** How long the picture keeps breathing after the layout settles, in milliseconds. The drift exists so the
 *  graph does not look dead the moment it stops, and that impression is made in the first seconds; after this
 *  it is a still picture that wakes for a three-pixel wobble, which on a phone is heat and battery. The number
 *  lives here so the test that waits for the app to go quiet waits for the same length of time the app uses. */
export const IDLE_DRIFT_MS = 10_000;

/** How much of the picture must still be on the canvas after any pan or zoom: a quarter of the canvas's
 *  shorter side. Enough that a note is visibly there and the picture can always be dragged back. */
export const KEEP_FRACTION = 0.25;

/** The one rule every view change obeys, whatever moved it: a pan, a pinch, a wheel, the zoom buttons, a fit.
 *
 *  Two promises. If the whole picture fits on the canvas it stays wholly on it - that is what "all the notes
 *  show" means when there is room for them. If the picture is bigger than the canvas (which is what zooming
 *  in is for), at least a quarter of the canvas's shorter side still shows part of it, so no gesture can put
 *  the notes somewhere with nothing on screen to grab and no hint of which way they went.
 *
 *  It used to keep the content's *centre* on the canvas, which was the wrong rule in both directions: at a
 *  zoom where the picture is wider than the screen it forbade looking at the outer clusters at all, and a
 *  zoom - unlike a pan - was never clamped, so a pinch on an empty corner could push every note off the frame
 *  and leave a blank canvas. Clamping here, in one place, is what makes both of those unreachable. */
export function clampView(view: GraphView, nodes: readonly GraphNode[], width: number, height: number): GraphView {
  if (!nodes.length || width <= 0 || height <= 0) return view;
  let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
  for (const n of nodes) {
    if (n.x < minX) minX = n.x;
    if (n.x > maxX) maxX = n.x;
    if (n.y < minY) minY = n.y;
    if (n.y > maxY) maxY = n.y;
  }
  // Where the picture lands on the canvas. A node is a dot with a label under it, not a point, so the band it
  // needs is part of the rectangle: a picture fitted to its centres alone has its last name off the edge.
  const left = width / 2 + view.panX + minX * view.zoom - LABEL_BAND;
  const right = width / 2 + view.panX + maxX * view.zoom + LABEL_BAND;
  const top = height / 2 + view.panY + minY * view.zoom - LABEL_BAND;
  const bottom = height / 2 + view.panY + maxY * view.zoom + LABEL_BAND;
  const shift = (near: number, far: number, room: number) => {
    if (far - near <= room) {
      // It fits: keep all of it on the canvas, moving it only as far as it must go to be inside.
      if (near < 0) return -near;
      if (far > room) return room - far;
      return 0;
    }
    // Bigger than the canvas: keep a slice of it in view.
    const keep = room * KEEP_FRACTION;
    if (far < keep) return keep - far;
    if (near > room - keep) return room - keep - near;
    return 0;
  };
  const dx = shift(left, right, width);
  const dy = shift(top, bottom, height);
  return dx || dy ? { zoom: view.zoom, panX: view.panX + dx, panY: view.panY + dy } : view;
}

export function fitView(
  nodes: readonly GraphNode[],
  width: number,
  height: number,
  padding = 40,
  labelHalf = LABEL_BAND,
): GraphView {
  if (!nodes.length || width <= 0 || height <= 0) return { ...VIEW_DEFAULTS };
  let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
  for (const n of nodes) {
    if (n.x < minX) minX = n.x;
    if (n.x > maxX) maxX = n.x;
    if (n.y < minY) minY = n.y;
    if (n.y > maxY) maxY = n.y;
  }
  // A node is not a point: its dot has a radius and its label hangs under it. Fitting the centres alone put the
  // right-hand note's name off the edge of the screen on his phone, which is what Fit looked like it was for.
  // Both the padding and that band are screen pixels, so they come off the room before the scale is solved.
  // The band is only a floor for the horizontal room: a name is drawn at a fixed size on screen, so a long
  // title is wider than the band at any zoom, and a fixed band left "Welcome to MindCraft" hanging off the
  // right edge of his phone after a Fit. The caller passes the widest half-label it can draw, in screen pixels.
  const spanX = Math.max(1, maxX - minX);
  const spanY = Math.max(1, maxY - minY);
  const roomX = Math.max(1, width - 2 * (padding + Math.max(LABEL_BAND, labelHalf)));
  const roomY = Math.max(1, height - 2 * (padding + LABEL_BAND));
  const zoom = clamp(Math.min(roomX / spanX, roomY / spanY), FIT_ZOOM_MIN, ZOOM_MAX);
  const cx = (minX + maxX) / 2;
  const cy = (minY + maxY) / 2;
  return { zoom, panX: -cx * zoom, panY: -cy * zoom };
}
