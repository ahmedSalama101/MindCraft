"use client";
import { useEffect, useRef } from "react";
import { Note, findByTitle } from "@/lib/notes";
import { linkTargets } from "@/lib/links";

type N = { id: string; title: string; x: number; y: number; vx: number; vy: number; deg: number };

export default function Graph({ notes, activeId, onOpen }: { notes: Note[]; activeId: string | null; onOpen: (id: string) => void }) {
  const ref = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    const canvas = ref.current!;
    const ctx = canvas.getContext("2d")!;
    const dpr = window.devicePixelRatio || 1;
    let W = 0, H = 0, raf = 0, alive = true;
    const nodes: N[] = notes.map((n, i) => {
      const a = (i / Math.max(1, notes.length)) * Math.PI * 2;
      return { id: n.id, title: n.title, x: Math.cos(a) * 80, y: Math.sin(a) * 80, vx: 0, vy: 0, deg: 0 };
    });
    const idx = new Map(nodes.map((n) => [n.id, n]));
    const edges: [N, N][] = [];
    for (const n of notes) {
      for (const l of new Set(linkTargets(n.content))) {
        const t = findByTitle(notes, l);
        if (t && t.id !== n.id) {
          const a = idx.get(n.id)!, b = idx.get(t.id)!;
          edges.push([a, b]); a.deg++; b.deg++;
        }
      }
    }
    const resize = () => {
      const r = canvas.getBoundingClientRect();
      W = r.width; H = r.height;
      canvas.width = W * dpr; canvas.height = H * dpr;
    };
    resize();
    const ro = new ResizeObserver(resize); ro.observe(canvas);

    let drag: N | null = null, moved = false, down = { x: 0, y: 0 };
    const pos = (e: PointerEvent) => { const r = canvas.getBoundingClientRect(); return { x: e.clientX - r.left - W / 2, y: e.clientY - r.top - H / 2 }; };
    const hit = (p: { x: number; y: number }) => nodes.find((n) => Math.hypot(n.x - p.x, n.y - p.y) < 14 + n.deg * 1.5) || null;
    const onDown = (e: PointerEvent) => { const p = pos(e); drag = hit(p); moved = false; down = p; if (drag) canvas.setPointerCapture(e.pointerId); };
    const onMove = (e: PointerEvent) => { if (!drag) return; const p = pos(e); if (Math.hypot(p.x - down.x, p.y - down.y) > 5) moved = true; drag.x = p.x; drag.y = p.y; drag.vx = 0; drag.vy = 0; };
    const onUp = () => { if (drag && !moved) onOpen(drag.id); drag = null; };
    canvas.addEventListener("pointerdown", onDown); canvas.addEventListener("pointermove", onMove); canvas.addEventListener("pointerup", onUp);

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

    const tick = () => {
      if (!alive) return;
      const c = palette();
      for (const a of nodes) {
        a.vx -= a.x * 0.004; a.vy -= a.y * 0.004;
        for (const b of nodes) {
          if (a === b) continue;
          let dx = a.x - b.x, dy = a.y - b.y; const d2 = dx * dx + dy * dy + 0.01, d = Math.sqrt(d2);
          const f = 1800 / d2; a.vx += (dx / d) * f; a.vy += (dy / d) * f;
        }
      }
      for (const [a, b] of edges) {
        const dx = b.x - a.x, dy = b.y - a.y, d = Math.sqrt(dx * dx + dy * dy) || 1;
        const f = (d - 90) * 0.02;
        a.vx += (dx / d) * f; a.vy += (dy / d) * f; b.vx -= (dx / d) * f; b.vy -= (dy / d) * f;
      }
      for (const n of nodes) { if (n === drag) continue; n.vx *= 0.82; n.vy *= 0.82; n.x += n.vx; n.y += n.vy; }
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.clearRect(0, 0, W, H);
      ctx.translate(W / 2, H / 2);
      ctx.strokeStyle = c.edge; ctx.lineWidth = 1;
      for (const [a, b] of edges) { ctx.beginPath(); ctx.moveTo(a.x, a.y); ctx.lineTo(b.x, b.y); ctx.stroke(); }
      ctx.font = "12px system-ui, sans-serif"; ctx.textAlign = "center";
      for (const n of nodes) {
        const r = 6 + Math.min(8, n.deg * 1.5);
        ctx.beginPath(); ctx.arc(n.x, n.y, r, 0, Math.PI * 2);
        ctx.fillStyle = n.id === activeId ? c.active : n.deg ? c.node : c.leaf; ctx.fill();
        ctx.fillStyle = c.label; ctx.fillText(n.title.length > 22 ? n.title.slice(0, 21) + "…" : n.title, n.x, n.y + r + 13);
      }
      raf = requestAnimationFrame(tick);
    };
    tick();
    return () => { alive = false; cancelAnimationFrame(raf); ro.disconnect(); canvas.removeEventListener("pointerdown", onDown); canvas.removeEventListener("pointermove", onMove); canvas.removeEventListener("pointerup", onUp); };
  }, [notes, activeId, onOpen]);

  return <canvas ref={ref} className="h-full w-full touch-none" />;
}
