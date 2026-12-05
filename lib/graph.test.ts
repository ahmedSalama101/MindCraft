import { describe, expect, it } from "vitest";
import { GRAPH_DEFAULTS, type GraphModel, type GraphNode, buildGraph, labelledNodes, stepSimulation } from "./graph";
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
    expect(model.nodes[0].vx).toBeCloseTo((-50 * 1800) / 2500.01 ** 1.5, 9);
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
      speed = stepSimulation(model).maxSpeed;
      steps++;
    }
    expect(speed, "a 60-node layout has to settle rather than animate forever").toBeLessThanOrEqual(
      GRAPH_DEFAULTS.settleSpeed,
    );
    expect(steps, "and it has to settle quickly enough to be worth stopping").toBeLessThan(600);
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
