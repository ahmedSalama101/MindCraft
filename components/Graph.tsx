"use client";
import { useEffect, useMemo, useRef } from "react";
import { Note } from "@/lib/notes";
import {
  GRAPH_DEFAULTS,
  type GraphNode,
  buildGraph,
  cacheLayout,
  labelledNodes,
  reheat,
  restoreLayout,
  stepSimulation,
} from "@/lib/graph";

/** The graph view.
 *
 *  The simulation itself lives in `lib/graph.ts`, where it can be measured: at 2,000 notes all-pairs
 *  repulsion was two million distance computations per frame. What is left here is the canvas, the
 *  pointer, and the two rules about when to spend a frame:
 *
 *  - the loop stops once the layout has stopped moving, and starts again only when something that can
 *    move it happens (a drag, a new set of notes, a resize). A settled graph used to keep animating a
 *    still picture, which on a phone is battery for nothing;
 *  - opening a note no longer rebuilds the layout. `activeId` is read through a ref and the canvas is
 *    redrawn, so looking at a note does not throw the graph across the screen.
 */
export default function Graph({ notes, activeId, onOpen }: { notes: Note[]; activeId: string | null; onOpen: (id: string) => void }) {
  const ref = useRef<HTMLCanvasElement>(null);
  /** Read inside the draw and pointer handlers, so a change of active note is a repaint and not a rebuild. */
  const activeRef = useRef(activeId);
  /** Set by the effect below, called when only the selection changed. */
  const repaint = useRef<(() => void) | null>(null);

  const model = useMemo(() => {
    const built = buildGraph(notes);
    // The layout from last time, when this is the same graph: leaving the tab and coming back must show
    // the picture that was there, not the starting ring settled all over again. `restoreLayout` leaves
    // the heat at 0, which is how the effect below knows it can draw once and not simulate.
    restoreLayout(built);
    return built;
  }, [notes]);
  const labelled = useMemo(() => labelledNodes(model.nodes, null), [model]);

  // The selection is a repaint, not a rebuild: the layout stays where it is and only the colours and
  // the labels change, so opening a note no longer throws the graph across the screen.
  useEffect(() => {
    activeRef.current = activeId;
    repaint.current?.();
  }, [activeId]);

  useEffect(() => {
    const canvas = ref.current!;
    const ctx = canvas.getContext("2d")!;
    const dpr = window.devicePixelRatio || 1;
    let W = 0, H = 0, raf = 0, alive = true, running = false, still = 0, drawn = 0;
    const { nodes, edges } = model;

    const resize = () => {
      const r = canvas.getBoundingClientRect();
      W = r.width; H = r.height;
      canvas.width = W * dpr; canvas.height = H * dpr;
      draw();
    };

    let drag: GraphNode | null = null, moved = false, down = { x: 0, y: 0 };
    const pos = (e: PointerEvent) => { const r = canvas.getBoundingClientRect(); return { x: e.clientX - r.left - W / 2, y: e.clientY - r.top - H / 2 }; };
    const hit = (p: { x: number; y: number }) => nodes.find((n) => Math.hypot(n.x - p.x, n.y - p.y) < 14 + n.deg * 1.5) || null;

    // The canvas cannot take a Tailwind class, so it reads the same tokens the rest of the app reads,
    // once per theme change rather than once per frame. Hard-coded hex here was a second palette: it did
    // not move when the theme did, and the violet it painted is not in the brand system at all.
    let themed: string | null = null;
    let colours = { edge: "", node: "", leaf: "", active: "", label: "" };
    const palette = () => {
      const key = document.documentElement.className;
      if (key === themed) return colours;
      themed = key;
      const cs = getComputedStyle(document.documentElement);
      const rgb = (name: string) => `rgb(${cs.getPropertyValue(name).trim().split(/\s+/).join(", ")})`;
      colours = {
        edge: rgb("--line-strong"),
        node: rgb("--accent-2"),
        leaf: rgb("--dim"),
        active: rgb("--accent"),
        label: rgb("--ink"),
      };
      return colours;
    };

    // Three fill colours and one stroke colour, so the frame is drawn in a handful of canvas calls instead
    // of one per edge and one per node: at 2,000 notes that was 2,000 strokes and 2,000 fills, and the
    // drawing cost more than the simulation that had just been made linear.
    function draw() {
      const c = palette();
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.clearRect(0, 0, W, H);
      ctx.translate(W / 2, H / 2);
      const active = activeRef.current;
      ctx.strokeStyle = c.edge;
      ctx.lineWidth = 1;
      ctx.beginPath();
      for (const [a, b] of edges) { ctx.moveTo(a.x, a.y); ctx.lineTo(b.x, b.y); }
      ctx.stroke();
      // One path per colour: the nodes that are leaves, the nodes that are hubs, the one that is open.
      const groups: [string, GraphNode[]][] = [
        [c.leaf, []],
        [c.node, []],
        [c.active, []],
      ];
      for (const n of nodes) {
        const bucket = n.id === active ? groups[2] : n.deg ? groups[1] : groups[0];
        bucket[1].push(n);
      }
      for (const [colour, group] of groups) {
        if (!group.length) continue;
        ctx.fillStyle = colour;
        ctx.beginPath();
        for (const n of group) {
          const r = 6 + Math.min(8, n.deg * 1.5);
          ctx.moveTo(n.x + r, n.y);
          ctx.arc(n.x, n.y, r, 0, Math.PI * 2);
        }
        ctx.fill();
      }
      ctx.font = "12px system-ui, sans-serif";
      ctx.textAlign = "center";
      ctx.fillStyle = c.label;
      for (const n of nodes) {
        // A label is the expensive part of a frame and unreadable in a hairball: a large graph labels its
        // hubs and the note on screen, a small one labels everything.
        if (!labelled.has(n.id) && n.id !== active) continue;
        const r = 6 + Math.min(8, n.deg * 1.5);
        ctx.fillText(n.title.length > 22 ? n.title.slice(0, 21) + "…" : n.title, n.x, n.y + r + 13);
      }
    }

    const frame = () => {
      if (!alive) return;
      const { meanSpeed } = stepSimulation(model, GRAPH_DEFAULTS, drag);
      draw();
      drawn++;
      // The average node's speed, not the fastest one: one hot node in a corner is not a picture that is
      // still travelling, and waiting for the fastest one meant the frame cap did all the stopping.
      still = meanSpeed <= GRAPH_DEFAULTS.settleSpeed ? still + 1 : 0;
      if (still >= GRAPH_DEFAULTS.settleFrames || drawn >= GRAPH_DEFAULTS.maxFrames) {
        // The layout has stopped moving: the last frame is drawn, so nothing more is asked for until
        // something that can move it happens.
        running = false;
        return;
      }
      raf = requestAnimationFrame(frame);
    };
    const start = () => {
      still = 0;
      drawn = 0;
      if (running || !alive) return;
      running = true;
      raf = requestAnimationFrame(frame);
    };
    repaint.current = draw;

    const onDown = (e: PointerEvent) => {
      const p = pos(e);
      drag = hit(p);
      moved = false;
      down = p;
      if (drag) {
        // A drag is something the person did, so the layout gets its heat back: the rest of the graph
        // makes room for the node being moved.
        reheat(model);
        canvas.setPointerCapture(e.pointerId);
      }
      start();
    };
    const onMove = (e: PointerEvent) => {
      if (!drag) return;
      const p = pos(e);
      if (Math.hypot(p.x - down.x, p.y - down.y) > 5) moved = true;
      drag.x = p.x; drag.y = p.y; drag.vx = 0; drag.vy = 0;
      start();
    };
    const onUp = () => {
      if (drag && !moved) onOpen(drag.id);
      // Let go where the finger left it: no force went into it while it was held, and what is left of its
      // velocity goes too, so it does not shoot off the moment it is released.
      if (drag) {
        drag.vx = 0;
        drag.vy = 0;
      }
      drag = null;
      start();
    };
    canvas.addEventListener("pointerdown", onDown); canvas.addEventListener("pointermove", onMove); canvas.addEventListener("pointerup", onUp);
    const ro = new ResizeObserver(resize); ro.observe(canvas);
    resize();
    // A layout restored from the last visit is already settled: draw it and leave the loop alone.
    if (model.alpha === 0) draw();
    else start();

    return () => {
      alive = false;
      cacheLayout(model);
      cancelAnimationFrame(raf);
      ro.disconnect();
      repaint.current = null;
      canvas.removeEventListener("pointerdown", onDown);
      canvas.removeEventListener("pointermove", onMove);
      canvas.removeEventListener("pointerup", onUp);
    };
  }, [model, labelled, onOpen]);

  return <canvas ref={ref} className="h-full w-full touch-none" />;
}
