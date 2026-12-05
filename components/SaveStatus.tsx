"use client";
import type { SaveState } from "@/lib/store";

/** The quiet half: says "Saving…" while a write is in flight and "Saved" only after it committed.
 *  Nothing is claimed while a write has failed; the banner below carries that. */
export function SaveStatus({ state }: { state: SaveState }) {
  if (state.state === "saving") return <span className="text-xs text-dim">Saving…</span>;
  if (state.state === "saved") return <span className="text-xs text-dim">Saved</span>;
  return null;
}

/** The loud half: a failed write stays on screen with a retry, because a note that did not reach
 *  the device must never look saved. */
export default function SaveBanner({ message, onRetry }: { message: string; onRetry: () => void }) {
  return (
    <div role="alert" className="z-50 flex shrink-0 items-start gap-3 border-b border-red-900 bg-red-950 px-4 py-3 text-sm text-red-100">
      <p className="min-w-0 flex-1" dir="auto">{message}</p>
      <button onClick={onRetry} className="shrink-0 rounded-md bg-red-100 px-3 py-1.5 text-sm font-medium text-red-950">Retry</button>
    </div>
  );
}
