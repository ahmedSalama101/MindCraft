import { describe, expect, it } from "vitest";
import {
  DENSITY_FROM,
  GRAPH_DEFAULTS,
  REPULSION_MAX,
  RING_RADIUS_MAX,
  type GraphModel,
  type GraphNode,
  buildGraph,
  cacheLayout,
  densityFor,
  fitView,
  forgetLayout,
  labelledNodes,
  layoutKey,
  localGraph,
  reheat,
  restoreLayout,
  stepSimulation,
  zoomAt,
} from "./graph";
import type { Note } from "./notes";

const note = (id: string, title: string, content = ""): Note => ({
  id,
  title,
  folder: "",
  content,
  created: 1,
  updated: 1,
});

/** Nodes on a ring, for the cases that are about the simulation rather than about building the graph. */
const ring = (count: number, radius = 600): GraphModel => ({
  nodes: Array.from({ length: count }, (_, i) => {
    const a = (i / count) * Math.PI * 2;
    return { id: `n${i}`, title: `Node ${i}`, x: Math.cos(a) * radius, y: Math.sin(a) * radius, vx: 0, vy: 0, deg: 0 };
  }),
  edges: [],
});

const at = (x: number, y: number): GraphNode => ({ id: `${x},${y}`, title: "n", x, y, vx: 0, vy: 0, deg: 0 });

describe("building the graph", () => {
  it("makes one node per note and one edge per resolvable link", () => {
    const notes = [note("a", "Alpha", "see [[Beta]] and [[Gamma]]"), note("b", "Beta", ""), note("c", "Gamma", "")];
    const model = buildGraph(notes);
    expect(model.nodes.map((n) => n.id)).toEqual(["a", "b", "c"]);
    expect(model.edges.map(([from, to]) => [from.title, to.title])).toEqual([
      ["Alpha", "Beta"],
      ["Alpha", "Gamma"],
    ]);
    expect(model.nodes.find((n) => n.title === "Alpha")?.deg).toBe(2);
    expect(model.nodes.find((n) => n.title === "Beta")?.deg).toBe(1);
  });

  it("drops a link to itself and a link to a note that is not here", () => {
    const model = buildGraph([note("a", "Alpha", "[[Alpha]] and [[Nothing]]")]);
    expect(model.edges).toEqual([]);
    expect(model.nodes[0].deg).toBe(0);
  });

  it("places the first frame on a ring, so a big notebook does not start as a pile", () => {
    const model = buildGraph([note("a", "A"), note("b", "B"), note("c", "C"), note("d", "D")]);
    const radii = model.nodes.map((n) => Math.round(Math.hypot(n.x, n.y)));
    expect(new Set(radii)).toEqual(new Set([80]));
  });
});

describe("one frame of the simulation", () => {
  it("pushes two nearby nodes apart by repulsion/d²", () => {
    const model: GraphModel = { nodes: [at(-25, 0), at(25, 0)], edges: [] };
    const { applied } = stepSimulation(model, { centrePull: 0, damping: 1 });
    // Each node pushes itself away from the other, so the pair is counted once per node.
    expect(applied).toBe(2);
    // dx = -50 and d² carries the 0.01 the code adds so a stack of nodes cannot divide by zero, so the
    // left node is pushed left by 50 × 1800 / 2500.01^1.5 = 0.719996, the same number the old inline
    // loop produced.
    // The layout is at full heat on the first frame (alpha 0.96 of it), so the force is that fraction of
    // the raw one. Cooling is what makes a large graph stop instead of oscillating.
    expect(model.nodes[0].vx).toBeCloseTo((-50 * 1800) / 2500.01 ** 1.5 * 0.96, 9);
    expect(model.nodes[0].vx).toBeCloseTo(-model.nodes[1].vx, 9);
  });

  it("does not push two nodes that are further apart than the cutoff", () => {
    const model: GraphModel = { nodes: [at(-500, 0), at(500, 0)], edges: [] };
    const { applied } = stepSimulation(model, { centrePull: 0, damping: 1 });
    expect(applied).toBe(0);
    expect(model.nodes[0].vx).toBe(0);
  });

  it("holds the pinned node still, so a drag is not fought by the simulation", () => {
    const model = ring(3, 50);
    const pinned = model.nodes[0];
    const before = { x: pinned.x, y: pinned.y };
    const free = { x: model.nodes[1].x, y: model.nodes[1].y };
    stepSimulation(model, { centrePull: 0 }, pinned);
    expect({ x: pinned.x, y: pinned.y }, "the node under the pointer does not move").toEqual(before);
    expect(
      model.nodes[1].x !== free.x || model.nodes[1].y !== free.y,
      "every other node still moves",
    ).toBe(true);
  });

  it("stops moving once the layout has settled, which is what lets the caller stop asking for frames", () => {
    const model = ring(60);
    let steps = 0;
    let speed = Infinity;
    while (steps < 2000 && speed > GRAPH_DEFAULTS.settleSpeed) {
      speed = stepSimulation(model).meanSpeed;
      steps++;
    }
    expect(speed, "a 60-node layout has to settle rather than animate forever").toBeLessThanOrEqual(
      GRAPH_DEFAULTS.settleSpeed,
    );
    expect(steps, "and it has to settle quickly enough to be worth stopping").toBeLessThan(600);
  });

  it("settles before the frame cap at the size the notebook is allowed to reach", () => {
    // The cap is a backstop, not the mechanism: at 400 and 2,000 nodes the layout has to report itself
    // still well inside it, or "it settles" is a claim about a timer rather than about the picture.
    for (const count of [400, 2000]) {
      const model = ring(count, 80);
      model.edges = model.nodes.map((n, i) => [n, model.nodes[(i + 1) % count]] as [GraphNode, GraphNode]);
      let steps = 0;
      let speed = Infinity;
      while (steps < GRAPH_DEFAULTS.maxFrames && speed > GRAPH_DEFAULTS.settleSpeed) {
        speed = stepSimulation(model).meanSpeed;
        steps++;
      }
      expect(speed, `${count} nodes must settle, not be stopped by the cap`).toBeLessThanOrEqual(GRAPH_DEFAULTS.settleSpeed);
      expect(steps).toBeLessThan(GRAPH_DEFAULTS.maxFrames);
    }
  });

  it("gives a dragged node no forces at all, so letting go of it does not throw it", () => {
    // Two nodes on top of each other: unpinned, the repulsion between them is enormous.
    const model: GraphModel = { nodes: [at(0, 0), at(1, 0)], edges: [] };
    const held = model.nodes[0];
    stepSimulation(model, {}, held);
    expect(held.vx, "a held node accumulates nothing while it is held").toBe(0);
    expect(held.vy).toBe(0);
    expect({ x: held.x, y: held.y }).toEqual({ x: 0, y: 0 });

    // Released: it starts from rest, so one frame moves it by at most the speed limit and not by the
    // force it would have collected during the drag.
    const released = stepSimulation(model).maxSpeed;
    expect(released).toBeLessThanOrEqual(GRAPH_DEFAULTS.speedLimit);
    expect(Math.hypot(held.x, held.y), "the released node has not jumped").toBeLessThanOrEqual(
      GRAPH_DEFAULTS.speedLimit * 2,
    );
  });

  it("cools a large layout instead of letting it oscillate forever", () => {
    const model = ring(400, 80);
    const first = stepSimulation(model).meanSpeed;
    for (let i = 0; i < 60; i++) stepSimulation(model);
    const later = stepSimulation(model).meanSpeed;
    expect(later, "the layout has to be calmer after a second of frames than on its first").toBeLessThan(first);
    expect(model.alpha ?? 1).toBeLessThan(1);
  });
});

describe("density, which has to follow the size of the notebook", () => {
  it("leaves a small notebook exactly as it was", () => {
    // Everything below DENSITY_FROM keeps the ring and the repulsion the picture was tuned against: this
    // changes what a big graph looks like, not what a small one does.
    expect(densityFor(10)).toEqual({ ringRadius: 80, repulsion: GRAPH_DEFAULTS.repulsion });
    expect(densityFor(DENSITY_FROM).repulsion).toBe(GRAPH_DEFAULTS.repulsion);
    expect(densityFor(1)).toEqual({ ringRadius: 80, repulsion: GRAPH_DEFAULTS.repulsion });
  });

  it("grows both with the count, and stops at the caps", () => {
    const small = densityFor(150);
    const medium = densityFor(400);
    const large = densityFor(2000);
    expect(medium.ringRadius).toBeGreaterThan(small.ringRadius);
    expect(large.ringRadius).toBeGreaterThan(medium.ringRadius);
    expect(medium.repulsion).toBeGreaterThan(small.repulsion);
    // The repulsion reaches its cap before the ring does: doubling it past that is what left a 2,000-note
    // layout still drifting when its frame budget ran out.
    expect(large.repulsion).toBe(REPULSION_MAX);
    expect(densityFor(100_000).ringRadius).toBe(RING_RADIUS_MAX);
    expect(densityFor(100_000).repulsion).toBe(REPULSION_MAX);
  });

  it("starts a big notebook on the wider ring, not the small one", () => {
    const model = buildGraph(Array.from({ length: 600 }, (_, i) => note(`n${i}`, `N${i}`)));
    const radii = new Set(model.nodes.map((n) => Math.round(Math.hypot(n.x, n.y))));
    expect(radii).toEqual(new Set([Math.round(densityFor(600).ringRadius)]));
  });

  it("draws a big graph wider than the old fixed repulsion did, and still stops", () => {
    // The behaviour, not a pixel count: the same 600 notes settle wider with density than without it, and
    // both runs stop inside the frame budget. The numbers are printed so a change in them is visible.
    const run = (repulsion: number, count = 600) => {
      const model = ring(count, densityFor(count).ringRadius);
      let frames = 0;
      let stats = stepSimulation(model, { ...GRAPH_DEFAULTS, repulsion });
      while (frames < GRAPH_DEFAULTS.maxFrames && stats.meanSpeed > GRAPH_DEFAULTS.settleSpeed) {
        stats = stepSimulation(model, { ...GRAPH_DEFAULTS, repulsion });
        frames++;
      }
      const spread = model.nodes.reduce((sum, n) => sum + Math.hypot(n.x, n.y), 0) / model.nodes.length;
      return { frames, spread, meanSpeed: stats.meanSpeed };
    };
    const fixed = run(GRAPH_DEFAULTS.repulsion);
    const scaled = run(densityFor(600).repulsion);
    console.log("600 notes, fixed:", fixed, "scaled:", scaled);
    expect(scaled.spread).toBeGreaterThan(fixed.spread);
    expect(fixed.frames).toBeLessThanOrEqual(GRAPH_DEFAULTS.maxFrames);
    expect(scaled.frames).toBeLessThanOrEqual(GRAPH_DEFAULTS.maxFrames);

    // The same at the size the graph is built for: the frame budget still stops it, and the picture is
    // wider than the fixed repulsion made it.
    const bigFixed = run(GRAPH_DEFAULTS.repulsion, 2000);
    const bigScaled = run(densityFor(2000).repulsion, 2000);
    console.log("2000 notes, fixed:", bigFixed, "scaled:", bigScaled);
    expect(bigScaled.spread).toBeGreaterThan(bigFixed.spread);
    expect(bigScaled.frames).toBeLessThanOrEqual(GRAPH_DEFAULTS.maxFrames);
  });
});

describe("the cost of a frame at 2000 notes", () => {
  /** The number this replaces: all-pairs repulsion at 2,000 nodes is 2,000 × 1,999 / 2 = 1,999,000
   *  distance computations per frame, before a single pixel is drawn. */
  const allPairs = (n: number) => (n * (n - 1)) / 2;

  it("looks at a bounded number of candidates instead of every pair", () => {
    const model = ring(2000, 2000);
    const { scanned, applied } = stepSimulation(model);
    expect(scanned, "the grid must not degrade into all-pairs").toBeLessThan(allPairs(2000) / 10);
    expect(scanned).toBeLessThanOrEqual(2000 * GRAPH_DEFAULTS.scanLimit);
    expect(applied).toBeLessThanOrEqual(2000 * GRAPH_DEFAULTS.neighbourLimit);
  });

  it("stays bounded even when every node sits in one cell", () => {
    // The worst case for a grid: 2,000 nodes on top of each other are all candidates for each other.
    const model: GraphModel = {
      nodes: Array.from({ length: 2000 }, (_, i) => ({ id: `c${i}`, title: `c${i}`, x: 0, y: 0, vx: 0, vy: 0, deg: 0 })),
      edges: [],
    };
    const { scanned, applied } = stepSimulation(model);
    expect(scanned).toBeLessThanOrEqual(2000 * GRAPH_DEFAULTS.scanLimit);
    expect(applied).toBeLessThanOrEqual(2000 * GRAPH_DEFAULTS.neighbourLimit);
  });

  it("draws a frame at 2000 notes in a few milliseconds", () => {
    const model = ring(2000, 2000);
    stepSimulation(model); // warm up the JIT so the number is the steady state, not the first call
    const started = performance.now();
    const ROUNDS = 20;
    for (let i = 0; i < ROUNDS; i++) stepSimulation(model);
    const perFrame = (performance.now() - started) / ROUNDS;
    console.log(`graph: one frame of the simulation at 2000 nodes took ${perFrame.toFixed(2)}ms`);
    // Loose on purpose: this is a runner, not a phone. It catches an order-of-magnitude regression (the
    // all-pairs version is hundreds of milliseconds here) without failing a noisy machine.
    expect(perFrame, `one frame at 2000 nodes took ${perFrame.toFixed(1)}ms`).toBeLessThan(40);
  });
});

describe("which nodes get a label", () => {
  it("labels every node while the graph is small enough to read", () => {
    const model = ring(20);
    expect(labelledNodes(model.nodes, null).size).toBe(20);
  });

  it("labels the hubs and the active note only, once the graph is large", () => {
    const nodes = Array.from({ length: 2000 }, (_, i) => ({
      id: `n${i}`,
      title: `n${i}`,
      x: 0,
      y: 0,
      vx: 0,
      vy: 0,
      deg: i < 10 ? 9 : 0,
    }));
    const labelled = labelledNodes(nodes, "n1999");
    expect(labelled.has("n0"), "a hub keeps its label").toBe(true);
    expect(labelled.has("n500"), "a leaf loses it").toBe(false);
    expect(labelled.has("n1999"), "the note the person is looking at always keeps it").toBe(true);
    expect(labelled.size).toBeLessThanOrEqual(11);
  });
});

describe("the layout that survives the tab", () => {
  it("comes back exactly where it was, and settled, for the same graph", () => {
    forgetLayout();
    const notes = [note("a", "A", "[[B]]"), note("b", "B", "")];
    const first = buildGraph(notes);
    first.nodes[0].x = 111;
    first.nodes[0].y = -222;
    for (let i = 0; i < 5; i++) stepSimulation(first);
    cacheLayout(first);
    const settled = first.nodes.map((n) => ({ id: n.id, x: n.x, y: n.y }));

    // A fresh mount builds the graph again from the same notes.
    const second = buildGraph(notes);
    expect(restoreLayout(second), "the same graph has to get its layout back").toBe(true);
    expect(second.nodes.map((n) => ({ id: n.id, x: n.x, y: n.y }))).toEqual(settled);
    expect(second.alpha, "a restored layout is already settled, so the loop must not run").toBe(0);
    expect(second.nodes.every((n) => n.vx === 0 && n.vy === 0)).toBe(true);
  });

  it("is thrown away when the notes or the links change", () => {
    forgetLayout();
    const notes = [note("a", "A", "[[B]]"), note("b", "B", "")];
    const first = buildGraph(notes);
    cacheLayout(first);
    expect(restoreLayout(buildGraph(notes))).toBe(true);

    const withAnother = [...notes, note("c", "C", "")];
    expect(restoreLayout(buildGraph(withAnother)), "a new note means a new layout").toBe(false);

    // Same notes, one more link between them: the shape changed, so the positions are not reused.
    const relinked = [note("a", "A", "[[B]]"), note("b", "B", "[[A]]")];
    expect(layoutKey(buildGraph(relinked))).not.toBe(layoutKey(buildGraph(notes)));
  });
});

describe("the local graph", () => {
  /** a — b — c — d, in one direction only, so an undirected walk has to be what makes it work. */
  const chain = () =>
    buildGraph([
      note("a", "A", "[[B]]"),
      note("b", "B", "[[C]]"),
      note("c", "C", "[[D]]"),
      note("d", "D", ""),
    ]);

  it("keeps the notes within the given number of links, walking links in both directions", () => {
    const model = chain();
    expect(localGraph(model, "b", 1).nodes.map((n) => n.id).sort()).toEqual(["a", "b", "c"]);
    expect(localGraph(model, "b", 2).nodes.map((n) => n.id).sort()).toEqual(["a", "b", "c", "d"]);
    expect(localGraph(model, "a", 1).nodes.map((n) => n.id).sort()).toEqual(["a", "b"]);
  });

  it("keeps only the edges whose two ends are both in the picture", () => {
    const local = localGraph(chain(), "b", 1);
    expect(local.edges.map(([a, b]) => [a.title, b.title])).toEqual([
      ["A", "B"],
      ["B", "C"],
    ]);
  });

  it("is the whole notebook when there is no open note, or no depth", () => {
    const model = chain();
    expect(localGraph(model, null, 2)).toBe(model);
    expect(localGraph(model, "b", 0)).toBe(model);
  });

  it("puts the subset where the full layout put it, so changing the depth does not throw the picture about", () => {
    const model = chain();
    const before = model.nodes.find((n) => n.id === "b")!;
    before.x = 123;
    before.y = -45;
    const after = localGraph(model, "b", 1).nodes.find((n) => n.id === "b")!;
    expect({ x: after.x, y: after.y }).toEqual({ x: 123, y: -45 });
    // A copy, not the node itself: see the two cases below for what sharing it cost.
    expect(after).not.toBe(before);
  });

  it("hands the view a copy, so dragging in it cannot move the full layout", () => {
    // The defect this pins: the subset held the same node objects as the full model, a drag simulates
    // whatever model it is given, and so moving a node in the local view moved it in the whole picture.
    // Two depth changes were enough to leave the layout thousands of pixels from where it settled.
    const model = chain();
    for (const n of model.nodes) { n.x = n.id.charCodeAt(0) * 10; n.y = 0; }
    const settled = model.nodes.map((n) => ({ id: n.id, x: n.x, y: n.y }));
    const local = localGraph(model, "b", 1);
    reheat(local);
    for (let i = 0; i < 20; i++) stepSimulation(local, GRAPH_DEFAULTS);
    const after = model.nodes.map((n) => ({ id: n.id, x: n.x, y: n.y }));
    expect(after, "the full layout must be exactly where it was").toEqual(settled);
  });

  it("carries no heat of its own, so a depth change is one draw and not a handful of frames", () => {
    // The loop starts when the model it is handed is hot. A subset inherited the full layout's alpha and
    // restarted the simulation for a few frames every time the depth changed.
    expect(localGraph(chain(), "b", 1).alpha).toBe(0);
  });

  it("gives the same layout back when the depth returns to the whole notebook", () => {
    const model = chain();
    const before = model.nodes.map((n) => ({ id: n.id, x: n.x, y: n.y }));
    // Look at one note, simulate that view, then ask for the whole notebook again.
    const local = localGraph(model, "b", 1);
    reheat(local);
    for (let i = 0; i < 10; i++) stepSimulation(local, GRAPH_DEFAULTS);
    const back = localGraph(model, "b", 0);
    expect(back).toBe(model);
    expect(back.nodes.map((n) => ({ id: n.id, x: n.x, y: n.y }))).toEqual(before);
  });
});

describe("the view", () => {
  it("keeps the point under the fingers still while zooming", () => {
    const at = { x: 100, y: -40 };
    const zoomed = zoomAt({ zoom: 1, panX: 0, panY: 0 }, 2, at);
    expect(zoomed.zoom).toBe(2);
    // The graph point that was under `at` has to still be under it: screen = pan + world * zoom.
    expect(zoomed.panX + 100 * zoomed.zoom).toBeCloseTo(at.x, 9);
    expect(zoomed.panY + -40 * zoomed.zoom).toBeCloseTo(at.y, 9);
  });

  it("stops at the zoom limits instead of shrinking the graph to nothing", () => {
    expect(zoomAt({ zoom: 3, panX: 0, panY: 0 }, 4, { x: 0, y: 0 }).zoom).toBe(3);
    expect(zoomAt({ zoom: 0.2, panX: 0, panY: 0 }, 0.1, { x: 0, y: 0 }).zoom).toBe(0.2);
  });

  it("fits every node inside the canvas, with a margin", () => {
    const nodes = [at(-300, -100), at(300, 100)];
    const view = fitView(nodes, 400, 300, 20);
    const screens = nodes.map((n) => ({ x: n.x * view.zoom + view.panX, y: n.y * view.zoom + view.panY }));
    for (const p of screens) {
      expect(Math.abs(p.x)).toBeLessThanOrEqual(200);
      expect(Math.abs(p.y)).toBeLessThanOrEqual(150);
    }
    // It is the biggest view that still fits: the wider axis sets the scale, so it comes out near the edge.
    expect(Math.max(...screens.map((p) => Math.abs(p.x)))).toBeGreaterThan(180);
  });
});
