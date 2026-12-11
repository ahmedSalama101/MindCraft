import { describe, expect, it } from "vitest";
import { type GraphEdge, type GraphModel, type GraphNode, GRAPH_DEFAULTS, buildGraph, ringRadiusFor, stepSimulation } from "./graph";
import { D3_DEFAULTS, stepD3 } from "./graph-d3";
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
