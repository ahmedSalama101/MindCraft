/** What an action cost the main thread, for the debug readout.
 *
 *  Every measurement I can make from outside the app is a guess about his phone. This is the instrument that
 *  answers it on the device itself: a label, the milliseconds from the action to the frame after it (the
 *  moment a person could see the result), and the long tasks that landed in between - the stalls that are felt
 *  rather than seen. It only records when something asks it to, which only happens with `?debug=1`. */

export type FeelRecord = {
  /** What the person did, in their words: "open note", "typing", "search". */
  label: string;
  /** Milliseconds from the action to two frames later: one frame to do the work, one to paint it. */
  ms: number;
  /** Long tasks that overlapped the action, and the worst of them. */
  longTasks: number;
  worst: number;
  at: number;
};

let records: readonly FeelRecord[] = [];
const listeners = new Set<() => void>();
let longTasks: { start: number; duration: number }[] = [];
let watching = false;

/** The browser reports its own stalls; this keeps the last minute of them. */
function watch() {
  if (watching || typeof PerformanceObserver === "undefined") return;
  watching = true;
  try {
    new PerformanceObserver((list) => {
      for (const e of list.getEntries()) {
        longTasks.push({ start: e.startTime, duration: e.duration });
        if (longTasks.length > 80) longTasks = longTasks.slice(-80);
      }
    }).observe({ entryTypes: ["longtask"] });
  } catch {
    watching = false;
  }
}

export type FeelToken = { label: string; t0: number };

export function feelStart(label: string): FeelToken {
  watch();
  return { label, t0: performance.now() };
}

export function feelEnd(token: FeelToken) {
  requestAnimationFrame(() => requestAnimationFrame(() => {
    const end = performance.now();
    const hit = longTasks.filter((t) => t.start + t.duration > token.t0 && t.start < end);
    records = [...records.slice(-7), {
      label: token.label,
      ms: Math.round(end - token.t0),
      longTasks: hit.length,
      worst: Math.round(hit.reduce((w, t) => Math.max(w, t.duration), 0)),
      at: Date.now(),
    }];
    for (const l of listeners) l();
  }));
}

/** A gesture is not one action but a second of them, so it is measured over its whole length: the frames the
 *  display actually got, and the main-thread time that was blocked while a finger was moving. A pan that keeps
 *  the picture still should read as almost nothing blocked and a frame rate at the display's own rate, whatever
 *  the notebook's size. */
export function feelGestureStart(label: string): FeelToken {
  watch();
  return { label, t0: performance.now() };
}

export function feelGestureEnd(token: FeelToken, extra: { frames: number; notes: number; px: string }) {
  const end = performance.now();
  const ms = Math.round(end - token.t0);
  const hit = longTasks.filter((t) => t.start + t.duration > token.t0 && t.start < end);
  const blocked = Math.round(hit.reduce((sum, t) => sum + t.duration, 0));
  const fps = ms > 0 ? Math.round((extra.frames * 1000) / ms) : 0;
  records = [...records.slice(-7), {
    label: `${token.label} · ${fps} frames/s · ${blocked}ms blocked · ${extra.notes} notes · ${extra.px}`,
    ms,
    longTasks: hit.length,
    worst: Math.round(hit.reduce((w, t) => Math.max(w, t.duration), 0)),
    at: Date.now(),
  }];
  for (const l of listeners) l();
}

/** Runs `fn` and records what it cost. Used only when the debug flag is on, so nothing is observed otherwise. */
export function feel<T>(on: boolean, label: string, fn: () => T): T {
  if (!on) return fn();
  const token = feelStart(label);
  try {
    return fn();
  } finally {
    feelEnd(token);
  }
}

export const subscribeFeel = (l: () => void) => {
  listeners.add(l);
  return () => { listeners.delete(l); };
};
export const feelRecords = () => records;
const NO_RECORDS: readonly FeelRecord[] = [];
export const feelNothing = () => NO_RECORDS;

/** The numbers as plain text, so they can be copied off the phone and sent on. */
export function feelReport(device: string): string {
  const lines = records.map((r) => `${r.label}: ${r.ms}ms` + (r.longTasks ? ` (${r.longTasks} long task${r.longTasks === 1 ? "" : "s"}, worst ${r.worst}ms)` : " (nothing blocked)"));
  // The numbers first: the device line is long and wraps on a phone, and it must not push the numbers out of
  // the box he is reading them in.
  return ["MindCraft feel", ...(lines.length ? lines : ["(nothing recorded yet)"]), "", device].join("\n");
}
