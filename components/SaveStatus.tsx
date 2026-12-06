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
 *  the device must never look saved.
 *
 *  `action` is for a problem a retry cannot fix: a start that refuses because the device holds two copies,
 *  or a list of notebooks that does not validate. Retrying those does the same thing again, so the banner
 *  also says where the way out is - Settings, where the rescue section lives - and leaves Retry beside it. */
export default function SaveBanner({
  message,
  onRetry,
  action,
}: {
  message: string;
  onRetry: () => void;
  action?: { label: string; onClick: () => void };
}) {
  return (
    <div role="alert" className="z-50 flex shrink-0 items-start gap-3 border-b border-red-900 bg-red-950 px-4 py-3 text-sm text-red-100">
      <p className="min-w-0 flex-1" dir="auto">{message}</p>
      {action && (
        <button onClick={action.onClick} className="shrink-0 rounded-md bg-red-100 px-3 py-1.5 text-sm font-medium text-red-950">{action.label}</button>
      )}
      <button onClick={onRetry} className="shrink-0 rounded-md bg-red-100 px-3 py-1.5 text-sm font-medium text-red-950">Retry</button>
    </div>
  );
}
