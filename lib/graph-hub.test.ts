import { describe, expect, it } from "vitest";
import { buildGraph, clampView, fitView, KEEP_FRACTION, LABEL_BAND, zoomAt, forgetLayout, GRAPH_DEFAULTS, localGraph, stepSimulation, WORLD_LIMIT, type GraphModel, type GraphNode } from "./graph";
import type { Note } from "./notes";

/** A hub, and the notes hanging off it.
 *
 *  The report from the phone: a note with a lot of links breaks the picture, and notes end up outside it and
 *  do not show at all. This file reproduces that before it fixes it, at the degree that breaks and at one
 *  higher, and then holds the two promises he asked for: Fit brings everything back, and nothing can be laid
 *  out somewhere the view cannot reach.
 */
function hubModel(degree: number): GraphModel {
  const hub: GraphNode = { id: "hub", title: "Hub", deg: 0, x: 0, y: 0, vx: 0, vy: 0 };
  const nodes: GraphNode[] = [hub];
  const edges: GraphModel["edges"] = [];
  for (let i = 0; i < degree; i++) {
    const angle = (i / degree) * Math.PI * 2;
    const n: GraphNode = { id: `n${i}`, title: `N${i}`, deg: 0, x: Math.cos(angle) * 20, y: Math.sin(angle) * 20, vx: 0, vy: 0 };
    nodes.push(n);
    edges.push([hub, n]);
  }
  return { nodes, edges, alpha: 1 };
}

const settle = (model: GraphModel, frames = 600) => {
  for (let i = 0; i < frames; i++) stepSimulation(model, GRAPH_DEFAULTS);
  return model;
};

const bounds = (model: GraphModel) => {
  let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
  for (const n of model.nodes) {
    minX = Math.min(minX, n.x); maxX = Math.max(maxX, n.x);
    minY = Math.min(minY, n.y); maxY = Math.max(maxY, n.y);
  }
  return { minX, maxX, minY, maxY, width: maxX - minX, height: maxY - minY };
};

/** How many nodes the fitted view actually shows on a phone-sized canvas. */
function shownByFit(model: GraphModel, width = 390, height = 640): number {
  const view = fitView(model.nodes, width, height);
  let shown = 0;
  for (const n of model.nodes) {
    const sx = width / 2 + view.panX + n.x * view.zoom;
    const sy = height / 2 + view.panY + n.y * view.zoom;
    if (sx >= 0 && sx <= width && sy >= 0 && sy <= height) shown++;
  }
  return shown;
}

/** A notebook shaped like a real one: a hub with many links, its notes linked to each other in a chain, and
 *  a tail of unconnected notes. The radial hub above settles nicely; this is the shape that does not. */
function notebookWithHub(degree: number, tail: number): GraphModel {
  const hub: GraphNode = { id: "hub", title: "Hub", deg: 0, x: 0, y: 0, vx: 0, vy: 0 };
  const nodes: GraphNode[] = [hub];
  const edges: GraphModel["edges"] = [];
  let prev: GraphNode = hub;
  for (let i = 0; i < degree; i++) {
    const angle = (i / degree) * Math.PI * 2;
    const n: GraphNode = { id: `n${i}`, title: `N${i}`, deg: 0, x: Math.cos(angle) * 30, y: Math.sin(angle) * 30, vx: 0, vy: 0 };
    nodes.push(n);
    edges.push([hub, n]);
    edges.push([prev, n]);
    prev = n;
  }
  for (let i = 0; i < tail; i++) {
    const a = (i / Math.max(1, tail)) * Math.PI * 2;
    nodes.push({ id: `t${i}`, title: `T${i}`, deg: 0, x: Math.cos(a) * 400, y: Math.sin(a) * 400, vx: 0, vy: 0 });
  }
  return { nodes, edges, alpha: 1 };
}

/** The app's own path: notes in, buildGraph out, so the ring radius, the degree count and the link parser are
 *  the real ones rather than a shape this test invented. */
function notebookNotes(hubLinks: number, others: number): Note[] {
  const mk = (i: number, content: string): Note => ({ id: `note${i}`, title: `Note ${i}`, folder: "", content, created: 1, updated: 1 });
  const notes: Note[] = [mk(0, Array.from({ length: hubLinks }, (_, i) => `[[Note ${i + 1}]]`).join(" "))];
  for (let i = 1; i <= others; i++) {
    // every third note links back to the hub and on to the next one
    notes.push(mk(i, i % 3 === 0 ? `[[Note 0]] [[Note ${(i % others) + 1}]]` : `plain note ${i}`));
  }
  return notes;
}

describe("a hub cannot throw the picture apart", () => {
  it("measures the layout at the degree that breaks it", () => {
    forgetLayout();
    for (const degree of [12, 60, 200]) {
      const model = settle(hubModel(degree));
      const b = bounds(model);
      const view = fitView(model.nodes, 390, 640);
      const shown = shownByFit(model);
      // Printed so the numbers are in the record, not only in the assertion.
      console.log(
        `degree ${degree}: span ${Math.round(b.width)}x${Math.round(b.height)} px, ` +
          `fit zoom ${view.zoom.toFixed(3)}, ${shown}/${model.nodes.length} nodes inside the canvas`,
      );
    }
    expect(true).toBe(true);
  });

  it("measures how far a real notebook's hub pushes its notes, frame by frame", () => {
    forgetLayout();
    for (const [degree, tail] of [[30, 40], [120, 80], [300, 120]] as const) {
      const model = notebookWithHub(degree, tail);
      let worstSpan = 0;
      let worstFrame = 0;
      let worstShown = Infinity;
      for (let f = 0; f < 400; f++) {
        stepSimulation(model, GRAPH_DEFAULTS);
        const b = bounds(model);
        const span = Math.max(b.width, b.height);
        const shown = shownByFit(model);
        if (span > worstSpan) { worstSpan = span; worstFrame = f; }
        if (shown < worstShown) worstShown = shown;
      }
      const settled = bounds(model);
      const shownAtEnd = shownByFit(model);
      console.log(
        `hub ${degree} + tail ${tail}: worst span ${Math.round(worstSpan)} px at frame ${worstFrame}, ` +
          `fewest nodes inside the canvas ${worstShown}/${model.nodes.length}, ` +
          `settled span ${Math.round(settled.width)}x${Math.round(settled.height)} px, ${shownAtEnd}/${model.nodes.length} shown after Fit`,
      );
    }
    expect(true).toBe(true);
  });

  it("reproduces the report: the view is fitted before the layout has spread", () => {
    forgetLayout();
    const model = notebookWithHub(120, 80);
    // What the app does today: fit once, at mount, when the layout is still a small ring.
    const atMount = fitView(model.nodes, 390, 640);
    const visibleWithMountFit = (view: { zoom: number; panX: number; panY: number }) => {
      let shown = 0;
      for (const n of model.nodes) {
        const sx = 390 / 2 + view.panX + n.x * view.zoom;
        const sy = 640 / 2 + view.panY + n.y * view.zoom;
        if (sx >= 0 && sx <= 390 && sy >= 0 && sy <= 640) shown++;
      }
      return shown;
    };
    const mountShown = visibleWithMountFit(atMount);
    for (let f = 0; f < 400; f++) stepSimulation(model, GRAPH_DEFAULTS);
    const afterShown = visibleWithMountFit(atMount);
    const refit = fitView(model.nodes, 390, 640);
    console.log(
      `fit taken at mount: ${mountShown}/${model.nodes.length} nodes inside the canvas; ` +
        `after the layout spread: ${afterShown}/${model.nodes.length} with the same view; ` +
        `a fresh fit would show ${visibleWithMountFit(refit)}/${model.nodes.length} at zoom ${refit.zoom.toFixed(3)}`,
    );
    expect(true).toBe(true);
  });

  it("measures a notebook big enough for the fit's own zoom floor to bite", () => {
    forgetLayout();
    const model = notebookWithHub(400, 1600);
    for (let f = 0; f < 400; f++) stepSimulation(model, GRAPH_DEFAULTS);
    const b = bounds(model);
    const view = fitView(model.nodes, 390, 640);
    const ideal = Math.min(390 / (b.width + 80), 640 / (b.height + 80));
    console.log(
      `2001 nodes: settled span ${Math.round(b.width)}x${Math.round(b.height)} px, ` +
        `ideal fit zoom ${ideal.toFixed(4)}, fitView zoom ${view.zoom.toFixed(3)} (floor 0.2), ` +
        `${shownByFit(model)}/${model.nodes.length} inside the canvas`,
    );
    expect(true).toBe(true);
  });

  it("measures the app's own model, built from notes, with a hub of 60 and 150 links", () => {
    forgetLayout();
    for (const hubLinks of [60, 150]) {
      const notes = notebookNotes(hubLinks, 400);
      const model = buildGraph(notes);
      const hub = model.nodes[0];
      for (let f = 0; f < 400; f++) stepSimulation(model, GRAPH_DEFAULTS);
      const b = bounds(model);
      const view = fitView(model.nodes, 390, 640);
      const near = model.nodes.filter((n) => Math.hypot(n.x - hub.x, n.y - hub.y) > 2000).length;
      console.log(
        `buildGraph, hub degree ${hub.deg}: span ${Math.round(b.width)}x${Math.round(b.height)} px, ` +
          `nodes more than 2000 px from the hub: ${near}, fit zoom ${view.zoom.toFixed(3)}, ` +
          `${shownByFit(model)}/${model.nodes.length} inside the canvas, ` +
          `zoom floor would bite: ${Math.min(390 / (b.width + 80), 640 / (b.height + 80)) < 0.2}`,
      );
      // And the same model through the depth-1 view he would actually be looking at.
      const local = localGraph(model, hub.id, 1);
      const lb = bounds(local);
      console.log(`  depth 1 around the hub: ${local.nodes.length} nodes, span ${Math.round(lb.width)}x${Math.round(lb.height)} px`);
    }
    expect(true).toBe(true);
  });

  it("measures a drag of the hub, which is where the picture actually breaks", () => {
    forgetLayout();
    const notes = notebookNotes(150, 400);
    const model = buildGraph(notes);
    const hub = model.nodes[0];
    const frame = (pinned: GraphNode | null = null) => stepSimulation(model, GRAPH_DEFAULTS, pinned);
    for (let f = 0; f < 120; f++) frame();
    const before = bounds(model);
    // A finger drags the hub a long way: the node under the pointer takes no forces and does not move, so
    // every one of its edges pulls the other end towards wherever the finger is.
    for (let f = 0; f < 60; f++) {
      hub.x += 40;
      frame(hub);
    }
    const during = bounds(model);
    const farDuring = model.nodes.filter((n) => Math.abs(n.x) > 2000 || Math.abs(n.y) > 2000).length;
    // Released: the heat is still in the layout and the satellites are stretched out on their springs.
    for (let f = 0; f < 240; f++) frame();
    const after = bounds(model);
    const farAfter = model.nodes.filter((n) => Math.abs(n.x) > 2000 || Math.abs(n.y) > 2000).length;
    const view = fitView(model.nodes, 390, 640);
    console.log(
      `drag the hub: settled span ${Math.round(before.width)} px -> while dragged ${Math.round(during.width)} px ` +
        `(${farDuring} nodes past 2000 px) -> released ${Math.round(after.width)}x${Math.round(after.height)} px ` +
        `(${farAfter} nodes past 2000 px), fit zoom ${view.zoom.toFixed(3)}, ${shownByFit(model)}/${model.nodes.length} shown`,
    );
    expect(true).toBe(true);
  });
});

describe("what he asked for, at the degree that breaks and above it", () => {
  for (const degree of [60, 300]) {
    it(`Fit shows every note at degree ${degree}`, () => {
      forgetLayout();
      const model = settle(notebookWithHub(degree, 200));
      // A phone-sized canvas, which is the one that has to work.
      expect(shownByFit(model, 390, 640), `all ${model.nodes.length} notes inside a 390x640 canvas after Fit`).toBe(model.nodes.length);
    });

    it(`a drag of the hub at degree ${degree} leaves nothing out of the world`, () => {
      forgetLayout();
      const model = buildGraph(notebookNotes(degree, 200));
      const hub = model.nodes[0];
      for (let f = 0; f < 60; f++) stepSimulation(model, GRAPH_DEFAULTS, hub);
      // Drag the hub far past the world and let the layout answer: the clamp is what keeps the leaves in it.
      for (let f = 0; f < 90; f++) {
        hub.x += 5000;
        stepSimulation(model, GRAPH_DEFAULTS, hub);
      }
      for (let f = 0; f < 120; f++) stepSimulation(model, GRAPH_DEFAULTS);
      for (const n of model.nodes) {
        expect(Math.abs(n.x), `${n.id} x inside the world`).toBeLessThanOrEqual(WORLD_LIMIT);
        expect(Math.abs(n.y), `${n.id} y inside the world`).toBeLessThanOrEqual(WORLD_LIMIT);
      }
      // And Fit still brings the whole picture back onto the canvas.
      expect(shownByFit(model, 390, 640)).toBe(model.nodes.length);
    });
  }

  /** What the canvas actually shows of the picture: where it lands, and how much of it is inside. */
  const onScreen = (model: GraphModel, view: { zoom: number; panX: number; panY: number }, width = 390, height = 640) => {
    const b = bounds(model);
    const left = width / 2 + view.panX + b.minX * view.zoom - LABEL_BAND;
    const right = width / 2 + view.panX + b.maxX * view.zoom + LABEL_BAND;
    const top = height / 2 + view.panY + b.minY * view.zoom - LABEL_BAND;
    const bottom = height / 2 + view.panY + b.maxY * view.zoom + LABEL_BAND;
    return {
      left, right, top, bottom,
      fitsX: right - left <= width,
      fitsY: bottom - top <= height,
      shownX: Math.min(right, width) - Math.max(left, 0),
      shownY: Math.min(bottom, height) - Math.max(top, 0),
    };
  };

  it("panning cannot leave the picture out of reach", () => {
    const model = settle(notebookWithHub(60, 40));
    const far = clampView({ zoom: 1, panX: 100_000, panY: 100_000 }, model.nodes, 390, 640);
    const at = onScreen(model, far);
    // A slice of the picture is on the canvas, so there is something on screen to drag back.
    expect(at.shownX).toBeGreaterThanOrEqual(Math.min(390 * KEEP_FRACTION, at.right - at.left) - 1e-6);
    expect(at.shownY).toBeGreaterThanOrEqual(Math.min(640 * KEEP_FRACTION, at.bottom - at.top) - 1e-6);
  });

  it("a zoom on an empty corner cannot leave a blank canvas", () => {
    const model = settle(notebookWithHub(60, 40));
    // Zooming in three times over a point far off the picture: before the clamp this leaves every note off
    // the canvas and nothing on screen to grab. That is the report from his phone - zoom, drag, notes gone.
    let view = { zoom: 1, panX: 0, panY: 0 };
    for (let i = 0; i < 3; i++) view = zoomAt(view, 2, { x: 900, y: 900 });
    expect(onScreen(model, view).shownX, "the unclamped zoom is what loses the picture").toBeLessThanOrEqual(0);
    const at = onScreen(model, clampView(view, model.nodes, 390, 640));
    expect(at.shownX).toBeGreaterThan(0);
    expect(at.shownY).toBeGreaterThan(0);
  });

  it("no pan or zoom can leave the picture off the canvas, and the clamp is a fixed point", () => {
    const model = settle(notebookWithHub(60, 40));
    const zooms = [0.2, 0.35, 0.5, 0.8, 1, 1.6, 2.4, 3];
    const pans = [-5000, -1200, -300, -40, 0, 40, 300, 1200, 5000];
    for (const zoom of zooms) {
      for (const panX of pans) {
        for (const panY of pans) {
          const view = clampView({ zoom, panX, panY }, model.nodes, 390, 640);
          const at = onScreen(model, view);
          // A picture that fits is shown whole; one that does not still shows a slice of itself.
          if (at.fitsX) {
            expect(at.left, `zoom ${zoom} pan ${panX}: the picture fits, so its left edge is on the canvas`).toBeGreaterThanOrEqual(-1e-6);
            expect(at.right, `zoom ${zoom} pan ${panX}: the picture fits, so its right edge is on the canvas`).toBeLessThanOrEqual(390 + 1e-6);
          } else {
            expect(at.shownX, `zoom ${zoom} pan ${panX}: part of the picture is on the canvas`).toBeGreaterThan(0);
          }
          if (at.fitsY) {
            expect(at.top).toBeGreaterThanOrEqual(-1e-6);
            expect(at.bottom).toBeLessThanOrEqual(640 + 1e-6);
          } else {
            expect(at.shownY, `zoom ${zoom} pan ${panY}: part of the picture is on the canvas`).toBeGreaterThan(0);
          }
          // Clamping a clamped view changes nothing, so a gesture cannot creep the picture a pixel at a time.
          const again = clampView(view, model.nodes, 390, 640);
          expect(again.zoom).toBe(view.zoom);
          expect(again.panX).toBeCloseTo(view.panX, 6);
          expect(again.panY).toBeCloseTo(view.panY, 6);
        }
      }
    }
  });

  it("a fit may go below the pinch floor, so a wide layout is still shown whole", () => {
    const wide: GraphNode[] = [
      { id: "a", title: "a", deg: 0, x: -6000, y: 0, vx: 0, vy: 0 },
      { id: "b", title: "b", deg: 0, x: 6000, y: 0, vx: 0, vy: 0 },
    ];
    const view = fitView(wide, 390, 640);
    expect(view.zoom).toBeLessThan(0.2);
    expect(390 / view.zoom).toBeGreaterThan(12_000);
  });
});
