import { describe, expect, it } from "vitest";
import { type GraphEdge, type GraphModel, type GraphNode, GRAPH_DEFAULTS, buildGraph, ringRadiusFor, stepSimulation } from "./graph";
import { D3_DEFAULTS, D3_PIXEL, d3OptionsFrom, stepD3 } from "./graph-d3";
import type { Note } from "./notes";

/** A graph of the given size with two links per note, built the way the app builds one, so both solvers
 *  start from the same ring and are asked the same question. */
function synthetic(count: number, seed = 7): GraphModel {
  let s = seed;
  const rand = () => ((s = (s * 1103515245 + 12345) % 2147483648) / 2147483648);
  const notes: Note[] = Array.from({ length: count }, (_, i) => ({
    id: `n${i}`, title: `Note ${i}`, content: "", created: 0, updated: 0, tags: [],
  })) as unknown as Note[];
  const model = buildGraph(notes);
  const seen = new Set<string>();
  for (let i = 0; i < count * 2; i++) {
    const a = model.nodes[Math.floor(rand() * count)];
    const b = model.nodes[Math.floor(rand() * count)];
    if (a === b) continue;
    const key = [a.id, b.id].sort().join(">");
    if (seen.has(key)) continue;
    seen.add(key);
    model.edges.push([a, b] as GraphEdge);
    a.deg++;
    b.deg++;
  }
  return model;
}

type Shape = { meanEdge: number; edgeCv: number; minPair: number; spread: number; frames: number };

function shape(model: GraphModel): Shape {
  const lens = model.edges.map(([a, b]) => Math.hypot(b.x - a.x, b.y - a.y));
  const meanEdge = lens.reduce((x, y) => x + y, 0) / Math.max(1, lens.length);
  const varr = lens.reduce((x, y) => x + (y - meanEdge) ** 2, 0) / Math.max(1, lens.length);
  let minPair = Infinity;
  for (let i = 0; i < model.nodes.length; i++)
    for (let j = i + 1; j < model.nodes.length; j++) {
      const d = Math.hypot(model.nodes[i].x - model.nodes[j].x, model.nodes[i].y - model.nodes[j].y);
      if (d < minPair) minPair = d;
    }
  const cx = model.nodes.reduce((s, n) => s + n.x, 0) / model.nodes.length;
  const cy = model.nodes.reduce((s, n) => s + n.y, 0) / model.nodes.length;
  const spread = Math.max(...model.nodes.map((n) => Math.hypot(n.x - cx, n.y - cy)));
  return { meanEdge, edgeCv: Math.sqrt(varr) / (meanEdge || 1), minPair, spread, frames: 0 };
}

function runOld(model: GraphModel, frames = 360): Shape {
  for (let i = 0; i < frames; i++) stepSimulation(model, {});
  return { ...shape(model), frames };
}

function runD3(model: GraphModel, frames = 360): Shape {
  for (let i = 0; i < frames; i++) stepD3(model, {});
  return { ...shape(model), frames };
}

describe("the d3 solver", () => {
  it("settles on a small graph, and reports how its picture compares with ours", () => {
    for (const count of [60, 200]) {
      const a = synthetic(count);
      const b = synthetic(count);
      expect(ringRadiusFor(count)).toBeGreaterThan(0);
      const ours = runOld(a);
      const d3 = runD3(b);
      console.log(
        `${count} notes  ours: edge ${ours.meanEdge.toFixed(1)} cv ${ours.edgeCv.toFixed(3)} minPair ${ours.minPair.toFixed(1)} spread ${ours.spread.toFixed(0)}` +
          `  |  d3: edge ${d3.meanEdge.toFixed(1)} cv ${d3.edgeCv.toFixed(3)} minPair ${d3.minPair.toFixed(1)} spread ${d3.spread.toFixed(0)}`,
      );
      expect(Number.isFinite(d3.meanEdge)).toBe(true);
      expect(d3.minPair).toBeGreaterThan(0);
    }
  });

  it("starts from the same ring and cools on the same schedule", () => {
    const model = synthetic(60);
    expect(model.alpha).toBeUndefined();
    stepD3(model);
    // d3 starts at alpha 1 and cools by alphaDecay on the first tick: alpha += (alphaTarget - alpha) * alphaDecay.
    expect(model.alpha).toBeCloseTo(1 - D3_DEFAULTS.alphaDecay, 9);
    expect(GRAPH_DEFAULTS.alphaMin).toBe(D3_DEFAULTS.alphaMin);
  });

  it("does not move the pinned node, and leaves no velocity in it", () => {
    const model = synthetic(30);
    const pinned: GraphNode = model.nodes[0];
    const x = pinned.x;
    const y = pinned.y;
    for (let i = 0; i < 20; i++) stepD3(model, {}, pinned);
    expect(pinned.x).toBe(x);
    expect(pinned.y).toBe(y);
    expect(pinned.vx).toBe(0);
    expect(pinned.vy).toBe(0);
  });
});

/** A notebook-shaped graph rather than a random one: a dozen folders of uneven size, each with a hub that
 *  most of its notes link to, most links inside the folder, a tenth of them across folders. His notes live on
 *  his phone and never leave it, so this is the closest thing to his notebook that can be measured here. */
function notebook(count = 400, seed = 11): GraphModel {
  let s = seed;
  const rand = () => ((s = (s * 1103515245 + 12345) % 2147483648) / 2147483648);
  const notes: Note[] = Array.from({ length: count }, (_, i) => ({
    id: `n${i}`, title: `Note ${i}`, content: "", created: 0, updated: 0, tags: [],
  })) as unknown as Note[];
  const model = buildGraph(notes);
  const sizes = [60, 45, 38, 30, 26, 22, 18, 15, 12, 9, 6, 4];
  const clusters: GraphNode[][] = [];
  let at = 0;
  for (const size of sizes) {
    clusters.push(model.nodes.slice(at, at + size));
    at += size;
  }
  if (at < count) clusters.push(model.nodes.slice(at));
  const link = (a: GraphNode, b: GraphNode) => {
    model.edges.push([a, b] as GraphEdge);
    a.deg++;
    b.deg++;
  };
  for (const members of clusters) {
    if (members.length < 2) continue;
    const hub = members[0];
    for (const m of members.slice(1)) if (rand() < 0.75) link(hub, m);
    for (const m of members.slice(1)) {
      if (members.length > 3 && rand() < 0.4) link(m, members[1 + Math.floor(rand() * (members.length - 1))]);
    }
    if (clusters.length > 1 && rand() < 0.9) {
      const other = clusters[Math.floor(rand() * clusters.length)];
      link(hub, other[Math.floor(rand() * other.length)]);
    }
  }
  return model;
}

describe("the two solvers on a notebook-shaped graph", () => {
  it("reports the picture each one makes, and how long a frame takes", () => {
    for (const count of [400, 1000]) {
      const a = notebook(count);
      const b = notebook(count);
      const t0 = performance.now();
      const ours = runOld(a);
      const oldMs = (performance.now() - t0) / 360;
      const t1 = performance.now();
      const d3 = runD3(b);
      const d3Ms = (performance.now() - t1) / 360;
      console.log(
        `${count} notes notebook-shaped  ours: edge ${ours.meanEdge.toFixed(1)} cv ${ours.edgeCv.toFixed(3)} minPair ${ours.minPair.toFixed(1)} spread ${ours.spread.toFixed(0)} ${oldMs.toFixed(2)}ms/frame` +
          `  |  d3: edge ${d3.meanEdge.toFixed(1)} cv ${d3.edgeCv.toFixed(3)} minPair ${d3.minPair.toFixed(1)} spread ${d3.spread.toFixed(0)} ${d3Ms.toFixed(2)}ms/frame`,
      );
      expect(d3.minPair).toBeGreaterThan(0);
    }
  }, 60000);
});

describe("the switch between the two solvers", () => {
  it("keeps the sliders' meaning: the tuned settings are d3's defaults in pixels", () => {
    const o = d3OptionsFrom({ repulsion: 1800, springLength: 90, centrePull: 0.004 });
    expect(o.charge).toBeCloseTo(D3_PIXEL.charge!, 6);
    expect(o.linkDistance).toBe(90);
    expect(o.centreStrength).toBeCloseTo(0.1, 6);
    // Nothing passed means the same picture as the preset, not d3's unitless numbers in a pixel canvas.
    expect(d3OptionsFrom({}).linkDistance).toBe(90);
    expect(d3OptionsFrom({}).charge).toBe(-270);
  });

  it("is d3's shape at three times the ruler, not a different shape", () => {
    const unit = runD3(synthetic(120), 200);
    const pixel = (() => {
      const m = synthetic(120);
      for (let i = 0; i < 200; i++) stepD3(m, D3_PIXEL);
      return shape(m);
    })();
    expect(pixel.meanEdge / unit.meanEdge).toBeGreaterThan(2.9);
    expect(pixel.meanEdge / unit.meanEdge).toBeLessThan(3.1);
    expect(Math.abs(pixel.edgeCv - unit.edgeCv)).toBeLessThan(0.02);
  });

  it("is what the graph asks for by default: the tuned solver", () => {
    expect(GRAPH_DEFAULTS.solver).toBe("ours");
  });
});
