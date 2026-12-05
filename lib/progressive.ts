"use client";
import { useCallback, useEffect, useState } from "react";

/** Runs `run` at the next idle moment and returns a cancel function.
 *
 *  requestIdleCallback is missing in Safari and in jsdom, so there is a timeout fallback. Either way the
 *  work happens on its own: the reader is never asked to press anything for the rest of a long note to
 *  appear. */
export function scheduleOnIdle(run: () => void, timeoutMs = 200): () => void {
  const w = typeof window === "undefined" ? undefined : (window as unknown as {
    requestIdleCallback?: (cb: () => void, opts?: { timeout: number }) => number;
    cancelIdleCallback?: (handle: number) => void;
  });
  if (w?.requestIdleCallback) {
    const handle = w.requestIdleCallback(run, { timeout: timeoutMs });
    return () => w.cancelIdleCallback?.(handle);
  }
  const handle = setTimeout(run, 0);
  return () => clearTimeout(handle);
}

/** How many render chunks to draw now, and a way to jump ahead.
 *
 *  The first chunk is drawn immediately; the rest follow one parse per idle callback, so a long note
 *  finishes rendering by itself and no single parse blocks the main thread. `resetKey` (the note id)
 *  starts another note back at one chunk without an effect. The setter is the fallback for a reader who
 *  scrolls faster than the render or for a chunk that is genuinely expensive. */
export function useProgressiveChunks(total: number, resetKey: string): [number, (n: number) => void] {
  const [state, setState] = useState<{ key: string; n: number }>({ key: resetKey, n: 1 });
  const shown = state.key === resetKey ? Math.min(state.n, Math.max(1, total)) : 1;
  useEffect(() => {
    if (shown >= total) return;
    return scheduleOnIdle(() => {
      setState((cur) => {
        const n = cur.key === resetKey ? cur.n : 1;
        return n >= total ? cur : { key: resetKey, n: n + 1 };
      });
    });
  }, [shown, total, resetKey]);
  const showAtLeast = useCallback((n: number) => setState({ key: resetKey, n }), [resetKey]);
  return [shown, showAtLeast];
}
