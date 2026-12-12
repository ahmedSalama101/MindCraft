"use client";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Note } from "@/lib/notes";
import { isBookmark } from "@/lib/favourites";
import { type ColourGroup, noteColor } from "@/lib/note-colour";
import {
  GRAPH_DEFAULTS,
  IDLE_DRIFT_MS,
  LABEL_BAND,
  type GraphNode,
  type GraphOptions,
  type GraphView,
  VIEW_DEFAULTS,
  buildGraph,
  cacheLayout,
  clampView,
  fitView,
  type LabelCandidate,
  labelsAtZoom,
  labelsThatFit,
  localGraph,
  reheat,
  restoreLayout,
  stepSimulation,
  zoomAt,
} from "@/lib/graph";
import { bowOf, controlWithBow, distanceToCurve } from "@/lib/graph-curve";
import { readableOn } from "@/lib/palette";
import { d3OptionsFrom, stepD3 } from "@/lib/graph-d3";
import { type FeelToken, feelGestureEnd, feelGestureStart } from "@/lib/feel";

/** A node's radius: the bigger a note's degree, the bigger its dot. */
/** How big a dot is. 6px at the smallest and 14px at the biggest, by degree - the sizing he already had.
 *
 *  I shrank these to 1.7px to match the dots in his Obsidian recording, and he does not want them: at his
 *  notebook's size the small dots read as specks, and he asked for the size he knows. Put back exactly as it
 *  was. The fainter links stay, because that part he did not object to. */
const nodeRadius = (deg: number) => (deg <= 1 ? 4.5 : Math.min(17, 4.5 + 3.2 * Math.sqrt(deg - 1)));
/** A bookmark's half-width. Slightly under the radius so the square reads as the same weight as the dot. */
const squareHalf = (deg: number) => nodeRadius(deg) * 0.9;

/** A dot's radius in graph units, which is what the scaled canvas wants.
 *
 *  A dot is a size on screen, not a size in the picture: it grows as the square root of the zoom. At 100% it
 *  is exactly the size it has always been, and at 300% it is 1.7 times as big instead of 3 times - in the
 *  reference the dots stay modest at every zoom and the links do the growing. Zoomed out it also keeps them
 *  visible instead of shrinking them to specks. */
/** The name a node is drawn with. Truncated, because a label is a hint at which note this is, not the title:
 *  the whole name is in the panel, and a long one used to run off the frame. Shared with the fit, so the room
 *  Fit leaves is the room the name actually takes. */
const labelTextOf = (n: { title: string }) => (n.title.length > 22 ? n.title.slice(0, 21) + "…" : n.title);
const radiusAt = (deg: number, zoom: number) => nodeRadius(deg) / Math.sqrt(zoom);
const halfAt = (deg: number, zoom: number) => squareHalf(deg) / Math.sqrt(zoom);

/** A rounded square as a path segment. Drawn by hand rather than with `roundRect`, which older Safari
 *  does not have, and a missing call would blank every bookmark in the graph. */
function squarePath(ctx: CanvasRenderingContext2D, x: number, y: number, half: number, radius: number) {
  const r = Math.min(radius, half);
  ctx.moveTo(x - half + r, y - half);
  ctx.arcTo(x + half, y - half, x + half, y + half, r);
  ctx.arcTo(x + half, y + half, x - half, y + half, r);
  ctx.arcTo(x - half, y + half, x - half, y - half, r);
  ctx.arcTo(x - half, y - half, x + half, y - half, r);
  ctx.closePath();
}

/** The graph view.
 *
 *  The simulation lives in `lib/graph.ts`, where it can be measured: at 2,000 notes all-pairs repulsion
 *  was two million distance computations per frame. What is left here is the canvas, the pointer, and
 *  the rules about what to spend a frame on:
 *
 *  - the loop stops once the layout has stopped moving, and starts again only when something that can
 *    move it happens (a drag, a new set of notes, a resize);
 *  - opening a note is a repaint, not a rebuild, and the layout outlives the tab: the positions are
 *    cached on unmount and restored on mount, so coming back shows the picture that was there;
 *  - `depth` narrows the picture to the notes within that many links of the open one. A global graph at
 *    the size this app allows is a hairball; the local one is the view that answers a question.
 */
export default function Graph({
  notes,
  activeId,
  onOpen,
  depth = 0,
  folderHues,
  colourGroups,
  hiddenEdges,
  onHiddenEdge,
  options,
  arrows,
  labelZoom,
  colourBy,
}: {
  notes: Note[];
  activeId: string | null;
  /** The folder colours the person set, exactly the map the list dot and the note's edge tab read.
   *  A node is not given a colour of its own: a note in a folder takes the folder's hue from
   *  `folderColor`, so changing a folder's colour changes its nodes at the same moment it changes its
   *  dot. A note with no folder keeps the graph's own colouring (leaf, hub, open). */
  folderHues?: Record<string, number | string>;
  /** Colour groups from the graph's settings, in order. The first one that matches a note decides its colour;
   *  a colour the note carries itself still wins. */
  colourGroups?: readonly ColourGroup[];
  onOpen: (id: string) => void;
  depth?: number;
  /** The links meaning implies and the text never wrote, as pairs of note ids. Empty when the feature is off,
   *  which is how the graph he uses stays the graph it was until he turns it on. */
  hiddenEdges?: readonly { a: string; b: string }[];
  onHiddenEdge?: (a: string, b: string) => void;
  /** The layout's numbers, from the graph settings. Anything left out keeps the value the layout was tuned
   *  with, so a caller that passes nothing gets exactly the picture it got before there were settings. */
  options?: Partial<GraphOptions>;
  /** An arrowhead on each link, pointing from the note to what it links to. Off by default: a hairball of
   *  arrows is worse than a hairball. */
  arrows?: boolean;
  /** The zoom percentage below which labels stop being drawn. */
  labelZoom?: number;
  /** Which colour a node takes: the note's own, its folder's, or its first tag's. */
  colourBy?: "note" | "folder" | "tag";
}) {
  const ref = useRef<HTMLCanvasElement>(null);
  /** Read inside the draw and pointer handlers, so a change of active note is a repaint and not a rebuild. */
  const activeRef = useRef(activeId);
  /** The current pan and zoom, read by the frame and written by the controls. */
  const viewRef = useRef<GraphView>(VIEW_DEFAULTS);
  /** Set by the effect, called when only the selection or the transform changed. */
  const repaint = useRef<(() => void) | null>(null);
  /** Fit is only known once the canvas has been measured, so it waits for the first layout. */
  const fit = useRef<(() => void) | null>(null);
  /** True once the person pans, pinches or zooms. After that the view is theirs and the layout may not take
   *  it back; before it, a settle refits, so a graph that spread while it cooled is still shown whole. It is
   *  held here, not in the loop's effect, because that effect is torn down and rebuilt whenever App re-renders
   *  with a new note array: a person's zoom must not become "untouched" again because the loop was rebuilt,
   *  and a layout that came back from the cache is drawn without ever settling, so nothing else would notice. */
  const touchedRef = useRef(false);
  /** A Fit waiting to be honoured. Set by the control, taken by the next settle or by the next rebuild - a
   *  rebuild between the press and the settle used to lose the request and leave the picture cut. */
  const fitWantedRef = useRef(false);
  /** Whether this visit to the graph has taken its opening frame. The loop's effect is rebuilt on every
   *  re-render of App, and a fit taken on each of those would move the picture under the person's eyes. */
  const fittedRef = useRef(false);
  const [zoomLabel, setZoomLabel] = useState(100);
  /** Obsidian's graph has a pause, and so does this: the drift keeps the picture alive, and a person who
   *  wants to look at one arrangement without it moving under them has no other way to hold it still. */
  const [paused, setPaused] = useState(false);
  const pausedRef = useRef(false);
  /** Set inside the loop's effect, called when the pause is lifted: the loops stop scheduling themselves
   *  while paused, so something has to start them again. */
  const resume = useRef<() => void>(() => {});
  /** Also set inside the loop's effect: stopping the drift the moment the pause is pressed, rather than
   *  waiting for the next drift tick to notice. A tick that never comes leaves `drifting` true, and then any
   *  redraw recomputes the offsets from the clock and the "paused" picture keeps shifting. */
  const hold = useRef<() => void>(() => {});

  const full = useMemo(() => {
    const built = buildGraph(notes);
    // The layout from last time, when this is the same graph: leaving the tab and coming back must show
    // the picture that was there, not the starting ring settled all over again. `restoreLayout` leaves
    // the heat at 0, which is how the effect below knows it can draw once and not simulate.
    restoreLayout(built);
    return built;
  }, [notes]);
  const model = useMemo(() => localGraph(full, activeId, depth), [full, activeId, depth]);
  // Which notes a picture names is decided per frame from the zoom (labelsAtZoom), so nothing here has to be
  // memoised: the answer changes as the person zooms, not as the notes change.
  const local = depth > 0 && activeId !== null;

  /** Every view change goes through here, so the rule that keeps the picture on the canvas is applied once,
   *  to all of them: a pan, a pinch, a wheel, the zoom buttons, a fit, and the fit a settle takes. The clamp
   *  needs the nodes and the canvas size, which belong to the effect below, so it is reached through a ref. */
  const clampRef = useRef<((view: GraphView) => GraphView) | null>(null);
  const applyView = useCallback((next: GraphView) => {
    const view = clampRef.current ? clampRef.current(next) : next;
    viewRef.current = view;
    setZoomLabel(Math.round(view.zoom * 100));
    repaint.current?.();
  }, []);

  // The selection is a repaint, not a rebuild: the layout stays where it is and only the colours and the
  // labels change.
  useEffect(() => {
{ const w = window as unknown as Record<string, number>; w.__activeDraws = (w.__activeDraws ?? 0) + 1; }
    activeRef.current = activeId;
    repaint.current?.();
  }, [activeId]);

  // The two callbacks are read inside listeners that outlive the render that made them, so they live in
  // refs. A parent that passes a fresh arrow each render (App does, for the hidden-link tap) used to tear
  // the whole graph down and build it again on every one of its renders: the drift offsets were cleared
  // and re-applied each time, which measured as a 2.2px sawtooth at about 10Hz on the live build, and as
  // the canvas repainting twenty times a second for a picture that was not moving.
  const openRef = useRef(onOpen);
  const hiddenEdgeRef = useRef(onHiddenEdge);
  useEffect(() => {
    openRef.current = onOpen;
    hiddenEdgeRef.current = onHiddenEdge;
  }, [onOpen, onHiddenEdge]);

  useEffect(() => {
    // One object for the whole effect: the sliders are numbers on a settings record, and the loop reads the
    // same values the drawing does.
    const o: GraphOptions = { ...GRAPH_DEFAULTS, ...options };
    const showArrows = arrows ?? false;
    // The setting is a percentage ("45%"), the view's zoom is a fraction (0.45). One conversion, here, and
    // everything below this line compares fractions.
    const labelBelow = labelZoom && labelZoom > 0 ? labelZoom / 100 : 0.45;
    const canvas = ref.current!;
    const ctx = canvas.getContext("2d")!;
    // The canvas is the one thing here whose cost is the number of pixels it fills, and a phone reports a
    // device pixel ratio of 3: the scene is then drawn into 2.5 million pixels and every frame pays for all of
    // them. Measured on a 390x844 window at 400 notes with the CPU throttled six times, a drag ran at 7 frames
    // a second at 3x and 12 at 2x - the same picture, the same drawing calls, 1.8 times the frames. Two device
    // pixels per CSS pixel is what a phone screen resolves at arm's length; the third buys softness nobody can
    // see and costs every frame.
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    /** How much of that resolution a frame is drawn at. A drag or a zoom draws the whole scene every frame and
     *  the scene is what a frame costs, so while a finger is moving or a wheel is turning the frame is drawn at
     *  half resolution - the picture is a little soft for as long as the gesture lasts, and the moment it ends
     *  the full one is drawn. It is what a map does, and it is one number here plus one call to resize. */
    let quality = 1;
    /** The pan the bitmap on screen was painted at. A pan does not change the picture, only where it sits, so
     *  while the finger moves the painted frame is moved by the compositor and the difference is kept here for
     *  the one redraw that happens when the finger lifts. */
    let drawnPan = { x: 0, y: 0 };
    // What a gesture costs the phone that felt it. Only with `?debug=1`: the counters are two increments and a
    // frame request, but an instrument nobody asked for is still work on every gesture.
    const debugOn = () => typeof window !== "undefined" && new URLSearchParams(window.location.search).has("debug");
    let gTok: FeelToken | null = null;
    let gFrames = 0;
    let gRaf = 0;
    const gestureStart = (label: string) => {
      if (!debugOn()) return;
      gestureStop();
      gTok = feelGestureStart(label);
      gFrames = 0;
      const tick = () => {
        if (!gTok) return;
        gFrames++;
        gRaf = requestAnimationFrame(tick);
      };
      gRaf = requestAnimationFrame(tick);
    };
    const gestureStop = () => {
      if (!gTok) return;
      if (gRaf) cancelAnimationFrame(gRaf);
      gRaf = 0;
      const tok = gTok;
      gTok = null;
      feelGestureEnd(tok, { frames: gFrames, notes: nodes.length, px: `${canvas.width}x${canvas.height}` });
    };
    let settleTimer = 0;
    const setQuality = (q: number) => {
      if (q === quality) return;
      quality = q;
      resize();
    };
    /** A gesture is over when nothing has moved for this long: a pause inside a slow drag must not sharpen and
     *  soften the picture under the finger. */
    const GESTURE_END_MS = 140;
    const gestureMoving = () => {
      setQuality(0.5);
      clearTimeout(settleTimer);
      settleTimer = window.setTimeout(() => setQuality(1), GESTURE_END_MS) as unknown as number;
    };
    let W = 0, H = 0, raf = 0, alive = true, running = false, drawn = 0;
    const { nodes, edges } = model;
    // The hidden links as curves. The bow is decided once per layout against every other node - that is the
    // measurement that keeps a curve off its neighbours - and the control point is rebuilt from the current
    // positions each frame, so a curve always starts and ends on the notes it links as they are drawn.
    const nodeOf = new Map(nodes.map((n) => [n.id, n]));
    const hidden = (hiddenEdges ?? [])
      .map(({ a, b }) => ({ a: nodeOf.get(a), b: nodeOf.get(b) }))
      .filter((p): p is { a: GraphNode; b: GraphNode } => !!p.a && !!p.b)
      .map((p) => {
        const others = nodes.filter((n) => n !== p.a && n !== p.b).map((n) => ({ x: n.x, y: n.y }));
        return { ...p, ...bowOf({ x: p.a.x, y: p.a.y }, { x: p.b.x, y: p.b.y }, others) };
      });

    clampRef.current = (view) => clampView(view, nodes, W, H);

    const resize = () => {
      const r = canvas.getBoundingClientRect();
      W = r.width; H = r.height;
      canvas.width = Math.max(1, Math.round(W * dpr * quality));
      canvas.height = Math.max(1, Math.round(H * dpr * quality));
      // A Fit asked for before the canvas had a size is taken now that it has one.
      if (fitWantedRef.current && W && H) { fitWantedRef.current = false; applyView(fitTo()); }
      draw();
    };

    let drag: GraphNode | null = null, moved = false, down = { x: 0, y: 0 };
    /** Notes the person has dragged, held where they were let go. A drag is a decision about where a note
     *  belongs, so the layout makes room around it rather than pulling it back to where it was: what he asked
     *  for is that a note dragged stays where it lands. Held for this graph's lifetime - a different depth,
     *  filter or Layout builds a new picture and starts fresh. */
    const pinned = new Map<string, { x: number; y: number }>();
    /** The node the finger or the pointer is on, which is the only label drawn when zoomed out. */
    let pointerNode: GraphNode | null = null;
    /** The hidden link under the finger when the press began, if there was one. A node always wins: opening a
     *  note is what the graph is for, and a curve that stole the tap would be a worse control than no curve. */
    let edgeDown: { a: GraphNode; b: GraphNode } | null = null;
    const hiddenAt = (world: { x: number; y: number }) => {
      const reach = 10 / viewRef.current.zoom;
      for (const h of hidden) {
        const ax = h.a.x + (h.a.ox ?? 0), ay = h.a.y + (h.a.oy ?? 0);
        const bx = h.b.x + (h.b.ox ?? 0), by = h.b.y + (h.b.oy ?? 0);
        const ctrl = controlWithBow({ x: ax, y: ay }, { x: bx, y: by }, h.bow, h.side);
        if (distanceToCurve(world, { x: ax, y: ay }, { x: bx, y: by }, ctrl).distance < reach) return h;
      }
      return null;
    };
    let panning = false;
    const pinch = new Map<number, { x: number; y: number }>();
    let pinchSpan = 0;
    const centre = (e: PointerEvent) => {
      const r = canvas.getBoundingClientRect();
      return { x: e.clientX - r.left - W / 2, y: e.clientY - r.top - H / 2 };
    };
    /** Screen point (relative to the centre) to graph coordinates, through the current transform. */
    const toWorld = (p: { x: number; y: number }) => {
      const v = viewRef.current;
      return { x: (p.x - v.panX) / v.zoom, y: (p.y - v.panY) / v.zoom };
    };
    const hit = (world: { x: number; y: number }) =>
      nodes.find((n) => Math.hypot(n.x - world.x, n.y - world.y) < (14 + n.deg * 1.5) / viewRef.current.zoom) || null;

    // The canvas cannot take a Tailwind class, so it reads the same tokens the rest of the app reads,
    // once per theme change rather than once per frame. Hard-coded hex here was a second palette: it did
    // not move when the theme did, and the violet it painted is not in the brand system at all.
    let themed: string | null = null;
    let colours = { edge: "", node: "", leaf: "", active: "", label: "", bg: "", sky: "" };
    const palette = () => {
      const key = document.documentElement.className;
      if (key === themed) return colours;
      themed = key;
      const cs = getComputedStyle(document.documentElement);
      const rgb = (name: string) => `rgb(${cs.getPropertyValue(name).trim().split(/\s+/).join(", ")})`;
      const bg = rgb("--bg");
      // The node fill is the one colour the graph paints as a large disc. On the light theme the accent-2 pastel
      // is 2.25:1 against the paper and the dots nearly vanish; the system's own darker variant of the same hue
      // is 5.21:1, so the light theme draws with that and the dark theme keeps the pastel.
      const lightPaper = (() => {
        const parts = bg.match(/\d+/g)?.slice(0, 3).map(Number) ?? [0, 0, 0];
        return parts[0] * 0.299 + parts[1] * 0.587 + parts[2] * 0.114 > 140;
      })();
      colours = {
        edge: rgb("--line-strong"),
        // A hidden link is a different kind of edge, not a themed one: one bright sky blue in both themes, so
        // it never reads as a link the person wrote and never disappears into the theme's lines.
        sky: "rgb(56, 189, 248)",
        node: lightPaper ? rgb("--accent-2-ink") : rgb("--accent-2"),
        leaf: rgb("--dim"),
        active: rgb("--accent"),
        // A name is a label on a picture, not body text: at 16:1 across fifty of them the graph is a screen of
        // shouting words. The dim tone is 6.1:1 in the dark theme and 4.8:1 in the light one, which is legible
        // and quiet, and it is the same tone the app uses for every other secondary line.
        label: rgb("--dim"),
        bg: rgb("--bg"),
      };
      return colours;
    };

    // Idle drift: the layout has settled, but the picture should breathe instead of freezing. It is a
    // draw-time offset of a pixel or two, never a simulation step: no node moves in the model, so a drag
    // still picks up exactly what the finger is on, and anything that really moves the layout stops it.
    // 20 fps, because this is decoration: at 60 the same picture costs three times the frames.
    // The offset is read off the clock inside draw() rather than stored by a ticker, so anything that
    // draws - a tick, a resize, a rebuild because a parent re-rendered - draws the same position for the
    // same instant. Storing it meant every rebuild cleared it and the next tick put it back, which on the
    // live build was a 4px sawtooth at rest, measured as 29 of 70 frames jumping more than a pixel.
    // Reduce motion does not mean a dead picture, it means a slower and a smaller one. Gating the drift on
    // this setting is what made his graph go completely still the moment he let go of a node: on a phone
    // with Reduce Motion on, measured on root, the picture drew one distinct frame in five seconds. The
    // setting is the device's, not a switch in here, so the shape changes and the motion stays.
    const stillMotion = window.matchMedia("(prefers-reduced-motion: reduce)");
    const driftShape = () =>
      stillMotion.matches
        ? { amplitude: 1.6, period: 12000, fps: 12 } // graph units, so about two pixels at 100%
        : { amplitude: 3.2, period: 9000, fps: 24 };
    let drifting = false;
    /** The last label layout, and the key it was taken for. */
    let labelKey = "";
    let labelFrames = 0;
    let labelFit = new Set<string>();
    let labelAnchor: string | null = null;
    /** Measured widths, by text. `measureText` is the expensive call in the label pass and the answer for a
     *  given string and font never changes. */
    const widths = new Map<string, number>();
    const textWidth = (text: string) => {
      const known = widths.get(text);
      if (known !== undefined) return known;
      const w = ctx.measureText(text).width;
      widths.set(text, w);
      return w;
    };

    /** The widest name this picture can draw, in screen pixels, halved. A label is drawn at a fixed size on
     *  screen, so this is how far a name reaches past its dot at any zoom - and Fit has to leave that room, or
     *  "Welcome to MindCraft" hangs off the edge of the frame the moment the picture breathes. */
    const widestHalfLabel = () => {
      const font = ctx.font;
      ctx.font = "12px system-ui, sans-serif";
      let half = LABEL_BAND;
      for (const n of nodes) half = Math.max(half, ctx.measureText(labelTextOf(n)).width / 2);
      ctx.font = font;
      return half;
    };
    /** The fit to take now. Names are only drawn above the label threshold, so a picture that is zoomed out
     *  far enough to drop them is fitted to the dots alone and keeps its scale. */
    const fitTo = () => {
      const dots = fitView(nodes, W, H);
      return dots.zoom >= labelBelow ? fitView(nodes, W, H, undefined, widestHalfLabel()) : dots;
    };

    /** A stable phase for one note's drift, so a node keeps its place in the cycle across rebuilds. */
    function driftPhase(id: string): number {
      let h = 2166136261;
      for (let i = 0; i < id.length; i += 1) {
        h ^= id.charCodeAt(i);
        h = Math.imul(h, 16777619);
      }
      return ((h >>> 0) % 4096) / 4096 * Math.PI * 2;
    }

    function draw() {
      // The drift is not recomputed while the pause is on, whatever started this draw. Stopping the drift loop
      // at the press is the first line of defence; this is the second, because a draw that arrives from
      // anywhere else - a repaint, a resize, a re-render - would otherwise re-derive the offsets from the
      // clock and move a picture the person asked to hold still.
      if (drifting && !pausedRef.current) {
        const shape = driftShape();
        const t = (performance.now() / shape.period) * Math.PI * 2;
        for (let i = 0; i < nodes.length; i += 1) {
          // The phase comes from the note's id, not its place in the array: the array is rebuilt whenever
          // the note list changes, and an index-keyed phase made every node jump to its neighbour's
          // position in the cycle - 14px in one frame on the live build.
          const phase = driftPhase(nodes[i].id);
          // Two slow waves per axis, the second well off the first's frequency, so the nodes do not move in
          // step with each other and the picture reads as alive rather than as a mechanism. A single wave of
          // one and a half graph units was measurable and invisible: he called the result dead.
          nodes[i].ox = (Math.sin(t + phase) + 0.45 * Math.sin(t * 0.37 + phase * 1.7)) * shape.amplitude;
          nodes[i].oy = (Math.cos(t * 0.83 + phase) + 0.45 * Math.cos(t * 0.29 + phase * 2.1)) * shape.amplitude;
        }
      }
      const c = palette();
      const v = viewRef.current;
      // A node is drawn at its own position plus the idle drift's offset. Everything below goes through
      // these two, so the dots, the squares, the ring and the labels move together.
      const px = (n: GraphNode) => n.x + (n.ox ?? 0);
      const py = (n: GraphNode) => n.y + (n.oy ?? 0);
      { const w = window as unknown as Record<string, unknown>;
        w.__draws = ((w.__draws as number) ?? 0) + 1;
        const st = (w.__drawStacks as string[]) ?? (w.__drawStacks = []);
        if (w.__tracing && st.length < 30) st.push(new Error().stack ?? ""); }
      // Whatever shift the compositor was applying is now baked into this frame.
      if (canvas.style.transform) canvas.style.transform = "";
      drawnPan = { x: viewRef.current.panX, y: viewRef.current.panY };
      ctx.setTransform(dpr * quality, 0, 0, dpr * quality, 0, 0);
      ctx.clearRect(0, 0, W, H);
      ctx.translate(W / 2 + v.panX, H / 2 + v.panY);
      ctx.scale(v.zoom, v.zoom);
      const active = activeRef.current;
      // The links are texture, not lines. At full strength a few hundred of them is a grey mesh that hides
      // the dots; at a third they suggest the structure and leave the nodes to carry it, which is how the
      // reference reads. The arrows keep their own strength: an arrow is information, a link is not.
      ctx.strokeStyle = c.edge;
      ctx.lineWidth = 1 / v.zoom;
      ctx.globalAlpha = 0.34;
      ctx.beginPath();
      for (const [a, b] of edges) { ctx.moveTo(px(a), py(a)); ctx.lineTo(px(b), py(b)); }
      ctx.stroke();
      ctx.globalAlpha = 1;
      if (showArrows) {
        // One path for every arrowhead: a graph with a thousand links costs one fill, not a thousand.
        ctx.fillStyle = c.edge;
        ctx.beginPath();
        for (const [a, b] of edges) {
          const ax = px(a), ay = py(a), bx = px(b), by = py(b);
          const dx = bx - ax, dy = by - ay;
          const len = Math.hypot(dx, dy);
          if (len < 1) continue;
          const ux = dx / len, uy = dy / len;
          // The tip sits just outside the target's dot, so the arrow reads as pointing at it rather than
          // being swallowed by it.
          const tipX = bx - ux * (radiusAt(b.deg, v.zoom) + 2 / v.zoom);
          const tipY = by - uy * (radiusAt(b.deg, v.zoom) + 2 / v.zoom);
          const size = 5 / v.zoom;
          ctx.moveTo(tipX, tipY);
          ctx.lineTo(tipX - ux * size - uy * size * 0.5, tipY - uy * size + ux * size * 0.5);
          ctx.lineTo(tipX - ux * size + uy * size * 0.5, tipY - uy * size - ux * size * 0.5);
          ctx.closePath();
        }
        ctx.fill();
      }
      if (hidden.length) {
        ctx.strokeStyle = c.sky;
        ctx.lineWidth = 1.4 / v.zoom;
        ctx.beginPath();
        for (const h of hidden) {
          const ax = px(h.a), ay = py(h.a), bx = px(h.b), by = py(h.b);
          const ctrl = controlWithBow({ x: ax, y: ay }, { x: bx, y: by }, h.bow, h.side);
          ctx.moveTo(ax, ay);
          ctx.quadraticCurveTo(ctrl.x, ctrl.y, bx, by);
        }
        ctx.stroke();
      }
      // One path per colour: leaves, hubs, and the one note that is open. At 2,000 notes a call per node
      // was most of the frame.
      // One bucket per colour, so a folder is one fill rather than one fill per node. A note inside a
      // folder takes the folder's hue - the same value the list dot and the note's edge tab read - and a
      // note with no folder keeps the graph's own colouring. The open note keeps its folder colour and is
      // marked with a ring instead, so "which note am I in" never has to compete with "which folder".
      const noteOf = new Map(notes.map((n) => [n.id, n]));
      // A note's colour can be a theme token (`rgb(var(--tag-3))`), which the DOM resolves and the canvas does
      // not: one lookup per distinct colour per frame, so a tag's hue follows the theme like everything else.
      const resolved = new Map<string, string>();
      const resolve = (colour: string) => {
        const hit = resolved.get(colour);
        if (hit) return hit;
        const token = /^rgb\(var\((--[\w-]+)\)\)$/.exec(colour);
        let out = colour;
        if (token) {
          const parts = getComputedStyle(document.documentElement).getPropertyValue(token[1]).trim().split(/\s+/).join(", ");
          out = `rgb(${parts})`;
        } else if (/^#[0-9a-f]{6}$/i.test(colour)) {
          // A colour somebody chose can be anything, including something that disappears on this background.
          // Only its lightness is moved, and only as far as legibility needs: their colour, at a weight this
          // theme can carry. Never refused, never swapped for a near one.
          const paper = (getComputedStyle(document.documentElement).getPropertyValue("--bg").trim().split(/\s+/).map(Number));
          const onPaper = paper[0] * 0.299 + paper[1] * 0.587 + paper[2] * 0.114 > 140;
          out = readableOn(colour, onPaper ? "#F1F0EC" : "#0C0D10", 3.2, !onPaper);
        }
        resolved.set(colour, out);
        return out;
      };
      const groups = new Map<string, GraphNode[]>();
      // A bookmark is a rounded square, not a dot: the shape says "this one is a link" before the label is
      // read, and it keeps the same colour rule, so a folder's bookmarks still take the folder's hue.
      const squares = new Map<string, GraphNode[]>();
      for (const n of nodes) {
        const note = noteOf.get(n.id);
        // One reader for the colour (lib/note-colour.ts): the note's own, else its folder's, else the
        // graph's own shading. The dot on the row and the tab on the open note ask the same function.
        const own = note ? noteColor(note, folderHues, colourGroups, colourBy) : null;
        const colour = own ? resolve(own) : (n.deg ? c.node : c.leaf);
        const into = note && isBookmark(note) ? squares : groups;
        const bucket = into.get(colour);
        if (bucket) bucket.push(n); else into.set(colour, [n]);
      }
      // Leaves first, at a lower strength, then the hubs at full: a picture of fifty equal discs is a block of
      // colour, and the degree is what says which notes hold the structure.
      for (const [colour, group] of groups) {
        ctx.fillStyle = colour;
        ctx.globalAlpha = 0.78;
        ctx.beginPath();
        for (const n of group) {
          if (n.deg >= 3) continue;
          const r = radiusAt(n.deg, v.zoom);
          ctx.moveTo(px(n) + r, py(n));
          ctx.arc(px(n), py(n), r, 0, Math.PI * 2);
        }
        ctx.fill();
        ctx.globalAlpha = 1;
        ctx.beginPath();
        for (const n of group) {
          if (n.deg < 3) continue;
          const r = radiusAt(n.deg, v.zoom);
          ctx.moveTo(px(n) + r, py(n));
          ctx.arc(px(n), py(n), r, 0, Math.PI * 2);
        }
        ctx.fill();
      }
      for (const [colour, group] of squares) {
        ctx.fillStyle = colour;
        ctx.beginPath();
        for (const n of group) squarePath(ctx, px(n), py(n), halfAt(n.deg, v.zoom), 3);
        ctx.fill();
      }
      const openNode = nodes.find((n) => n.id === active);
      if (openNode) {
        // The ring says "you are here" and nothing else, so it takes as little of the node as it can: 1.5px,
        // sitting on the fill rather than 3px outside it with a gap. At 2.5px with a 3px offset the gold fill
        // was a small disc inside a blue circle and the open note read blue, which is the opposite of what
        // the folder colour is for.
        ctx.strokeStyle = c.active;
        ctx.lineWidth = 1.5 / v.zoom;
        ctx.beginPath();
        const openNote = noteOf.get(openNode.id);
        if (openNote && isBookmark(openNote)) {
          squarePath(ctx, px(openNode), py(openNode), halfAt(openNode.deg, v.zoom) + 0.9 / v.zoom, 3);
        } else {
          ctx.arc(px(openNode), py(openNode), radiusAt(openNode.deg, v.zoom) + 0.9 / v.zoom, 0, Math.PI * 2);
        }
        ctx.stroke();
        ctx.lineWidth = 1;
      }
      // A label is the expensive part of a frame and unreadable in a hairball: a large graph labels its
      // hubs and the note on screen, a small one labels everything. Zoomed far out, no label is legible.
      ctx.font = `${12 / v.zoom}px system-ui, sans-serif`;
      ctx.textAlign = "center";
      ctx.fillStyle = c.label;
      // A label sits outside the node, which puts it in the path of the edges: an edge crossing a title
      // struck through the letters. A halo in the canvas colour masks the line under the text instead, and
      // costs one extra stroke per label. It scales with the font so it stays a few pixels at any zoom.
      ctx.strokeStyle = c.bg;
      ctx.lineWidth = 3.5 / v.zoom;
      ctx.lineJoin = "round";
      ctx.miterLimit = 2;
      const labelText = labelTextOf;
      const labelY = (n: GraphNode) => py(n) + radiusAt(n.deg, v.zoom) + 13 / v.zoom;
      const drawLabel = (n: GraphNode) => {
        const text = labelText(n);
        ctx.strokeText(text, px(n), labelY(n));
        ctx.fillText(text, px(n), labelY(n));
      };
      if (v.zoom < labelBelow || quality < 1) {
        // Zoomed out, the names are gone: the picture is the shape, and a screen of small words over it is
        // noise. The one name that comes back is the node under his finger or his pointer - the note he is
        // asking about - and only that one, so touching a dot answers "which is this?" without turning every
        // label back on.
        if (pointerNode && nodes.includes(pointerNode)) drawLabel(pointerNode);
      } else {
        // Above the threshold the names have to earn their place: the hubs first, more of them as the picture
        // opens up, and none at all until the zoom has passed the threshold. Then each one is drawn where it
        // fits, so a label never lands on another label or across a dot.
        const named = labelsAtZoom(nodes, v.zoom, labelBelow, active);
        const order = [...nodes].sort((a, b) =>
          a.id === active ? -1 : b.id === active ? 1 : b.deg - a.deg);
        ctx.globalAlpha = named.alpha;
        // Which names fit is decided by the zoom and the picture, not by the idle drift: measuring every label
        // and testing every pair on each of the twenty frames a second the drift draws was the largest cost of a
        // still picture. The answer is kept while the zoom and the open note stay the same, and taken again
        // when either changes or once a second, so a node that moved still loses its name when it must.
        const key = `${v.zoom.toFixed(3)}|${active ?? ""}|${nodes.length}|${labelBelow}`;
        labelFrames += 1;
        if (key !== labelKey || labelFrames > 20) {
          labelKey = key;
          labelFrames = 0;
          const candidates: LabelCandidate[] = [];
          for (const n of order) {
            if (!named.ids.has(n.id)) continue;
            const text = labelText(n);
            const width = textWidth(text);
            candidates.push({ id: n.id, x: px(n), y: labelY(n) - 4 / v.zoom, w: width / v.zoom, h: 13 / v.zoom });
          }
          labelFit = labelsThatFit(candidates, nodes.map((n) => ({ id: n.id, x: px(n), y: py(n), r: radiusAt(n.deg, v.zoom) })));
          labelAnchor = order.find((n) => named.ids.has(n.id))?.id ?? null;
        }
        // The single most important name is drawn whatever is around it: the hub is what the picture is about,
        // and a graph whose biggest note is anonymous reads as a picture with no anchor at all.
        const anchorNode = labelAnchor ? nodes.find((n) => n.id === labelAnchor) : undefined;
        if (anchorNode) drawLabel(anchorNode);
        for (const n of order) if (labelFit.has(n.id) && n.id !== labelAnchor) drawLabel(n);
        ctx.globalAlpha = 1;
      }
      ctx.lineWidth = 1;
    }

    /** How often a settling layout is drawn. Eight frames in ten are skipped: the settle is a picture moving
     *  towards its rest, and four a second reads as movement without paying for the frames nobody can see. */
    const SETTLE_DRAW_MS = 250;
    let lastSettleDraw = 0;
    const frame = () => {
      if (!alive) return;
      const now = performance.now();
      // Paused: stop asking for frames. `running` goes false so lifting the pause starts the loop again
      // instead of finding it already running and doing nothing.
      if (pausedRef.current) {
        running = false;
        return;
      }
      if (o.solver === "d3") stepD3(model, d3OptionsFrom(o), drag);
      else stepSimulation(model, o, drag);
      // Held notes are put back after the step, so they still push the rest of the graph around without being
      // moved by it. The node under the finger is the finger's.
      for (const [id, at] of pinned) {
        const n = nodeOf.get(id);
        if (!n || n === drag) continue;
        n.x = at.x; n.y = at.y; n.vx = 0; n.vy = 0;
      }
{ const w = window as unknown as Record<string, number>; w.__frameDraws = (w.__frameDraws ?? 0) + 1; }
      // A settling layout is watched, not read: the picture is redrawn a few times a second while the heat is
      // still moving it, and once at full quality when it comes to rest. Drawing every frame of a four-hundred
      // note settle is what made the graph arrive frame by frame on a phone - the work is the same whether
      // anyone is looking, and a hand on the picture is not looking at the layout, it is panning it.
      const settledNow = (model.alpha ?? 0) <= o.alphaMin || drawn >= o.maxFrames;
      const interacting = panning || pinch.size > 0 || !!drag;
      if (!interacting && (settledNow || now - lastSettleDraw >= SETTLE_DRAW_MS)) {
        lastSettleDraw = now;
        draw();
      }
      drawn++;
      // The heat decides when the picture has settled, the way d3-force decides it: alpha fades by a fixed
      // decay and the loop ends when it reaches the floor. The old rule was an average-speed threshold held
      // for six frames, which cut the last of the motion off in a single frame - a stop rather than a settle.
      if ((model.alpha ?? 0) <= o.alphaMin || drawn >= o.maxFrames) {
        // The layout has stopped moving: the last frame is drawn, so nothing more is asked for until
        // something that can move it happens. Heat goes to zero, not to its floor: a settled layout that
        // kept `alphaMin` looked unsettled to the next mount, and every depth change restarted the loop
        // for a handful of frames that moved the picture for no reason.
        running = false;
        model.alpha = 0;
        // The layout spread while it cooled, so the fit taken at mount describes a picture that no longer
        // exists: a hub and its notes can end up outside the frame and stay there. Unless the person has
        // moved the view themselves, the settle fits what is actually there.
        if ((!touchedRef.current || fitWantedRef.current) && W && H) {
          fitWantedRef.current = false;
          fittedRef.current = true;
          applyView(fitTo());
        }
        startDrift();
        return;
      }
      raf = requestAnimationFrame(frame);
    };
    let driftRaf = 0;
    let driftLast = 0;
    const clearDrift = () => {
      for (const n of nodes) {
        n.ox = 0;
        n.oy = 0;
      }
    };
    const stopDrift = () => {
      drifting = false;
      if (driftRaf) { cancelAnimationFrame(driftRaf); clearTimeout(driftRaf); }
      driftRaf = 0;
    };
    /** How long the picture keeps breathing after the layout settles. The drift exists so the graph does not
     *  look dead the moment it stops, and that impression is made in the first seconds. After this it is a
     *  still picture that wakes sixty times a second and redraws twenty of them for a three-pixel wobble: on a
     *  phone that is heat, battery and a slower app to scroll, which is what "the graph is very heavy" is made
     *  of. Any interaction starts it again. */
    const DRIFT_MS = IDLE_DRIFT_MS;
    let driftStarted = 0;
    const driftTick = (now: number) => {
      if (!alive || !drifting) return;
      if (pausedRef.current) {
        drifting = false;
        driftRaf = 0;
        return;
      }
      if (now - driftStarted > DRIFT_MS) {
        drifting = false;
        driftRaf = 0;
        clearDrift();
{ const w = window as unknown as Record<string, number>; w.__upDraws = (w.__upDraws ?? 0) + 1; }
        draw();
        return;
      }
      // Sleep until the next frame is actually due instead of waking on every vsync to skip two of three: a
      // timeout at the drift's own rate, then one animation frame to draw in step with the display.
      const wait = 1000 / driftShape().fps - (now - driftLast);
      if (wait > 1) {
        driftRaf = window.setTimeout(() => {
          driftRaf = requestAnimationFrame(driftTick);
        }, wait) as unknown as number;
        return;
      }
      driftRaf = requestAnimationFrame(driftTick);
      if (now - driftLast < 1000 / driftShape().fps) return;
      driftLast = now;
      // A hand on the picture wins: while dragging, panning or pinching, a node drifting under a finger
      // reads as the graph fighting back.
      if (document.hidden || drag || panning || pinch.size) return;
{ const w = window as unknown as Record<string, number>; w.__driftDraws = (w.__driftDraws ?? 0) + 1; }
      draw();
    };
    const startDrift = () => {
      if (drifting || nodes.length === 0) return;
      drifting = true;
      driftLast = 0;
      driftStarted = performance.now();
      driftRaf = requestAnimationFrame(driftTick);
    };
    // The setting changed while the graph is open: the shape is read on every tick and every draw, so this
    // only has to paint the new one. It does not stop the drift - that was the bug, not the remedy.
{ const w = window as unknown as Record<string, number>; w.__motionDraws = (w.__motionDraws ?? 0) + 1; }
    const onMotionChange = () => draw();
    stillMotion.addEventListener("change", onMotionChange);

    const start = () => {
      drawn = 0;
      // The layout is about to move for a real reason, so the idle drift gets out of the way: its offsets
      // are zeroed rather than left to ride on top of a moving simulation.
      stopDrift();
      clearDrift();
      if (running || !alive) return;
      running = true;
      raf = requestAnimationFrame(frame);
    };
    repaint.current = draw;
    hold.current = () => stopDrift();
    resume.current = () => {
      if (!alive || pausedRef.current) return;
      if ((model.alpha ?? 0) > 0 && !running) start();
      else startDrift();
    };
    fit.current = () => {
      // A fit is a request to be framed, and it can arrive before the canvas has been measured - the graph tab
      // now mounts a frame after the tap, so the button can be pressed while W and H are still zero. The
      // request is remembered and honoured as soon as the size is known, instead of being dropped and leaving
      // the picture wherever the zoom had put it.
      fitWantedRef.current = true;
      if (!W || !H) return;
      // The layout may not have started yet (see above), so this is not conditioned on the loop running: the
      // next settle honours it, and if the picture is already still the fit taken now is the final one.
      applyView(fitTo());
    };

    const onDown = (e: PointerEvent) => {
      pinch.set(e.pointerId, centre(e));
      if (pinch.size === 2) {
        const [a, b] = [...pinch.values()];
        pinchSpan = Math.hypot(a.x - b.x, a.y - b.y);
        drag = null;
        panning = false;
        gestureStart("graph zoom");
        return;
      }
      const p = centre(e);
      const world = toWorld(p);
      const node = hit(world);
      // Touching a dot is asking which note it is: the name appears at the press, not after the tap lands.
      pointerNode = node;
      moved = false;
      down = p;
      edgeDown = node ? null : hiddenAt(world);
      if (node) {
        drag = node;
        // A drag is something the person did, so the layout gets its heat back: the rest of the graph
        // makes room for the node being moved.
        reheat(model);
        gestureStart("graph node drag");
        canvas.setPointerCapture(e.pointerId);
        start();
        draw();
      } else {
        // Nothing under the finger: drag the picture, not a node.
        panning = true;
        gestureStart("graph pan");
        canvas.setPointerCapture(e.pointerId);
      }
    };
    const onMove = (e: PointerEvent) => {
      if (pinch.has(e.pointerId)) pinch.set(e.pointerId, centre(e));
      if (pinch.size === 2) {
        const [a, b] = [...pinch.values()];
        const span = Math.hypot(a.x - b.x, a.y - b.y);
        if (pinchSpan > 0 && span > 0) {
          const mid = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
          touchedRef.current = true;
          fitWantedRef.current = false;
      gestureMoving();
          applyView(zoomAt(viewRef.current, span / pinchSpan, mid));
          pinchSpan = span;
        }
        return;
      }
      const p = centre(e);
      if (panning) {
        const v = viewRef.current;
        touchedRef.current = true;
        fitWantedRef.current = false;
        const moved2 = { ...v, panX: v.panX + (p.x - down.x), panY: v.panY + (p.y - down.y) };
        // A pan is the same picture in a different place, so nothing is drawn: the frame already on screen is
        // moved by the compositor, which costs a transform and no rasterisation at all, and the scene is drawn
        // once at full quality when the finger lifts. This is what a map does, and it is why a pan stays smooth
        // however many notes are in the picture.
        viewRef.current = clampRef.current ? clampRef.current(moved2) : moved2;
        down = p;
        (window as unknown as Record<string, number>).__pans = ((window as unknown as Record<string, number>).__pans ?? 0) + 1;
        canvas.style.transform = `translate3d(${viewRef.current.panX - drawnPan.x}px, ${viewRef.current.panY - drawnPan.y}px, 0)`;
        return;
      }
      if (!drag) {
        // Nothing is being held: this is a pointer moving over the picture, so the name follows the pointer.
        const under = hit(toWorld(p));
{ const w = window as unknown as Record<string, number>; w.__hoverDraws = (w.__hoverDraws ?? 0) + 1; }
        if (under !== pointerNode) { pointerNode = under; draw(); }
        return;
      }
      gestureMoving();
      if (Math.hypot(p.x - down.x, p.y - down.y) > 5) moved = true;
      const world = toWorld(p);
      drag.x = world.x;
      drag.y = world.y;
      drag.vx = 0;
      drag.vy = 0;
      start();
    };
    const onUp = (e: PointerEvent) => {
      pinch.delete(e.pointerId);
      if (pinch.size < 2) pinchSpan = 0;
      gestureStop();
      if (panning) {
        panning = false;
        // A tap that landed on a hidden link and did not turn into a pan: that is the link's own press.
        if (!moved && edgeDown) hiddenEdgeRef.current?.(edgeDown.a.id, edgeDown.b.id);
        // The gesture is over: one frame, at full quality, where the finger left the picture.
        draw();
        return;
      }
      if (drag && !moved) openRef.current(drag.id);
      // Let go where the finger left it: no force went into it while it was held, and what is left of its
      // velocity goes too, so it does not shoot off the moment it is released.
      if (drag) {
        drag.vx = 0;
        drag.vy = 0;
        if (moved) pinned.set(drag.id, { x: drag.x, y: drag.y });
      }
      drag = null;
      pointerNode = null;
      draw();
      start();
    };
    const onWheel = (e: WheelEvent) => {
      // A trackpad pinch arrives as a wheel with ctrlKey set; both are a zoom, and neither may scroll the
      // page out from under the graph.
      e.preventDefault();
      const factor = Math.exp(-e.deltaY * 0.0015);
      const r = canvas.getBoundingClientRect();
      const at = { x: e.clientX - r.left - W / 2, y: e.clientY - r.top - H / 2 };
      touchedRef.current = true;
      fitWantedRef.current = false;
      gestureMoving();
      applyView(zoomAt(viewRef.current, factor, at));
    };
    canvas.addEventListener("pointerdown", onDown);
    canvas.addEventListener("pointermove", onMove);
    canvas.addEventListener("pointerup", onUp);
    canvas.addEventListener("pointercancel", onUp);
    canvas.addEventListener("pointerleave", () => {
      if (!drag && pointerNode) { pointerNode = null; draw(); }
    });
    canvas.addEventListener("wheel", onWheel, { passive: false });
    const ro = new ResizeObserver(resize);
    ro.observe(canvas);
    resize();
    // A layout that came back from the cache is settled: draw it and leave the simulation loop alone, and
    // let it breathe. The drift used to start only from the settle branch of that loop, so the first
    // visit to the graph moved and every visit after it was a still picture: 143 frames over seven
    // seconds, one distinct frame, 0.00px of movement.
    // The cache is asked again here, not just in the memo above, because this effect is torn down and
    // rebuilt whenever App re-renders with a new note array (measured: 17 rebuilds in five seconds at
    // rest). Restarting the simulation on each of those was the jump that survived every other fix: 26 of
    // 71 frames at rest moving more than a pixel, up to 11px. A rebuild now redraws the same positions.
    const restoredNow = restoreLayout(model);
    if (model.alpha === 0 || restoredNow) {
      // A layout that came back is drawn, not simulated, so no settle comes to fit it - and the view is the
      // component's own, which a remount starts at 100% over the origin. At two thousand notes that is a
      // canvas with nothing on it until he presses Fit: coming back to the graph looked like an empty page.
      // The frame is taken here, unless the person has moved the view themselves.
      if (!touchedRef.current && !fittedRef.current && W && H) {
        fittedRef.current = true;
        applyView(fitTo());
      }
      // Drift first, draw second: the offset is read off the clock inside draw(), so a draw taken while
      // the drift is still off paints every node at zero offset and the next tick puts it back - one
      // frame at the wrong position, which measured as the last 2px jump at rest.
      startDrift();
      draw();
    } else start();

    return () => {
      alive = false;
      stopDrift();
      stillMotion.removeEventListener("change", onMotionChange);
      cacheLayout(full);
      cancelAnimationFrame(raf);
      ro.disconnect();
      repaint.current = null;
      fit.current = null;
      canvas.removeEventListener("pointerdown", onDown);
      canvas.removeEventListener("pointermove", onMove);
      canvas.removeEventListener("pointerup", onUp);
      canvas.removeEventListener("pointercancel", onUp);
      canvas.removeEventListener("wheel", onWheel);
    };
  }, [model, full, applyView, notes, folderHues, colourGroups, hiddenEdges, options, arrows, labelZoom]);

  useEffect(() => {
    pausedRef.current = paused;
    if (paused) hold.current?.();
    else resume.current?.();
  }, [paused]);

  const zoomBy = (factor: number) => applyView(zoomAt(viewRef.current, factor, { x: 0, y: 0 }));

  return (
    <div className="relative h-full w-full">
      <canvas ref={ref} className="h-full w-full touch-none" />
      <div className="absolute bottom-3 end-3 flex items-center gap-1 rounded-md bg-panel/90 px-1 py-1 text-xs text-dim shadow-sm">
        <button aria-label="Zoom out" onClick={() => zoomBy(1 / 1.25)} className="rounded px-2 py-1 active:bg-line">−</button>
        <span aria-live="polite" className="w-10 text-center tabular-nums">{zoomLabel}%</span>
        <button aria-label="Zoom in" onClick={() => zoomBy(1.25)} className="rounded px-2 py-1 active:bg-line">+</button>
        <button onClick={() => fit.current?.()} className="rounded px-2 py-1 active:bg-line">Fit</button>
        <button
          aria-label={paused ? "Resume the motion" : "Pause the motion"}
          aria-pressed={paused}
          onClick={() => setPaused((v) => !v)}
          className={`rounded px-2 py-1 active:bg-line ${paused ? "text-accent" : ""}`}
        >
          {paused ? "▶" : "❚❚"}
        </button>
      </div>
      {local && (
        // The badge is positioned with logical properties, so it has to inherit the page direction: a
        // `dir` on this div would move `start-3` to the other side and drop the badge on top of the zoom
        // controls in a right-to-left page. The direction fix belongs on the text inside it, where the
        // numbers were being reordered ("notes within 1 link 2").
        <div className="absolute bottom-3 start-3 rounded-md bg-panel/90 px-2 py-1 text-xs text-dim shadow-sm">
          <span dir="auto">
            <bdi>{model.nodes.length}</bdi> {model.nodes.length === 1 ? "note" : "notes"} within <bdi>{depth}</bdi> {depth === 1 ? "link" : "links"}
          </span>
        </div>
      )}
    </div>
  );
}
