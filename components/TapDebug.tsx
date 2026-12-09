"use client";
import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { deviceLine, eventLine, targetName } from "@/lib/tap-debug";

const TYPES = ["pointerdown", "touchstart", "pointerup", "touchend", "mousedown", "mouseup", "click"];

const subscribeNothing = () => () => {};
const readDevice = () => deviceLine({
  width: window.innerWidth,
  height: window.innerHeight,
  dpr: window.devicePixelRatio,
  standalone: window.matchMedia("(display-mode: standalone)").matches,
  agent: navigator.userAgent,
});
const noDevice = () => "";

/** A temporary instrument, on only when the page is opened with `?debug=1`.
 *
 *  It draws a strip at the top of the screen that answers, for one touch, the questions a phone cannot be
 *  asked from a desktop: which events arrived and in what order, what the browser said was under the finger,
 *  whether anything cancelled or stopped them, and whether the field took focus and where its caret went.
 *  It never runs for a normal visitor, it takes no pointer events of its own, and it is meant to be deleted
 *  once the phone stops lying to us. */
export default function TapDebug() {
  const [lines, setLines] = useState<string[]>([]);
  const waiting = useRef<Set<string>>(new Set());
  const head = useSyncExternalStore(subscribeNothing, readDevice, noDevice);

  useEffect(() => {
    const push = (line: string) => setLines((old) => [...old.slice(-9), line]);
    const name = (target: EventTarget | null) => targetName(target as { tagName?: string; className?: unknown } | null);
    const where = (e: Event) => {
      const p = e as PointerEvent & TouchEvent;
      const touch = (p.touches && p.touches[0]) || (p.changedTouches && p.changedTouches[0]);
      const x = Number.isFinite(p.clientX) ? p.clientX : touch ? touch.clientX : NaN;
      const y = Number.isFinite(p.clientY) ? p.clientY : touch ? touch.clientY : NaN;
      if (!Number.isFinite(x) || !Number.isFinite(y)) return "";
      return ` @${Math.round(x)},${Math.round(y)} hit=${name(document.elementFromPoint(x, y))}`;
    };
    const capture = (e: Event) => {
      waiting.current.add(e.type);
      push(eventLine({ type: e.type, target: name(e.target), prevented: false, stopped: false }) + where(e));
      setTimeout(() => {
        if (waiting.current.has(e.type)) push(`${e.type} STOPPED before window`);
      }, 0);
    };
    const bubble = (e: Event) => {
      waiting.current.delete(e.type);
      if (e.defaultPrevented) push(`${e.type} prevented by a handler`);
    };
    const focus = (e: Event) => {
      const now = document.activeElement as (HTMLTextAreaElement & { selectionStart?: number }) | null;
      push(`focus ${name(e.target)} active=${name(now)}${typeof now?.selectionStart === "number" ? ` sel=${now.selectionStart}` : ""}`);
      setTimeout(() => {
        const later = document.activeElement as (HTMLTextAreaElement & { selectionStart?: number }) | null;
        push(`+150ms active=${name(later)}${typeof later?.selectionStart === "number" ? ` sel=${later.selectionStart}` : ""}`);
      }, 150);
    };
    TYPES.forEach((type) => window.addEventListener(type, capture, true));
    TYPES.forEach((type) => window.addEventListener(type, bubble, false));
    window.addEventListener("focusin", focus, true);
    return () => {
      TYPES.forEach((type) => window.removeEventListener(type, capture, true));
      TYPES.forEach((type) => window.removeEventListener(type, bubble, false));
      window.removeEventListener("focusin", focus, true);
    };
  }, []);

  return (
    <div
      data-tap-debug="1"
      style={{
        position: "fixed",
        top: 0,
        left: 0,
        right: 0,
        zIndex: 2147483647,
        pointerEvents: "none",
        background: "rgba(0,0,0,0.86)",
        color: "#c9ffc9",
        font: "10px/1.3 ui-monospace,SFMono-Regular,Menlo,monospace",
        padding: "4px 6px",
        whiteSpace: "pre-wrap",
        wordBreak: "break-word",
        maxHeight: "46vh",
        overflow: "hidden",
      }}
    >
      <div style={{ color: "#8fd6ff" }}>{head}</div>
      {lines.map((line, i) => <div key={i}>{line}</div>)}
    </div>
  );
}
