"use client";
import { useState, useSyncExternalStore } from "react";
import { feelNothing, feelRecords, feelReport, subscribeFeel } from "@/lib/feel";
import { deviceLine } from "@/lib/tap-debug";

/** What the last few actions cost, on the screen of the phone that felt slow.
 *
 *  On only with `?debug=1`, like the tap strip, and it takes no pointer events except on Copy so that
 *  measuring an action never changes the action. The numbers are the ones a person can read: how long the
 *  thing they did took, and whether anything blocked the main thread while it happened. */
export default function FeelReadout() {
  const records = useSyncExternalStore(subscribeFeel, feelRecords, feelNothing);
  const [copied, setCopied] = useState(false);
  const device = () => deviceLine({
    width: window.innerWidth,
    height: window.innerHeight,
    dpr: window.devicePixelRatio,
    standalone: window.matchMedia("(display-mode: standalone)").matches,
    agent: navigator.userAgent,
  });

  const copy = async () => {
    const text = feelReport(device());
    try {
      await navigator.clipboard.writeText(text);
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    } catch {
      // No clipboard permission: select the text so it can be copied by hand.
      const box = document.getElementById("feel-report") as HTMLTextAreaElement | null;
      box?.select();
    }
  };

  const last = records[records.length - 1];
  // One line on the screen, the whole report behind Copy: the panel sits over the writing island, and an
  // instrument that hides the controls it is measuring is measuring something else.
  return (
    <div className="pointer-events-none fixed inset-x-0 bottom-[var(--island-clearance)] z-[60] flex justify-center p-1">
      <div className="pointer-events-auto flex max-w-full items-center gap-2 rounded-md border border-line bg-panel/95 px-2 py-0.5 text-[11px] leading-tight text-dim shadow-sm">
        <span className="font-semibold text-ink">Feel</span>
        <span data-testid="feel-line" className="truncate">
          {last ? `${last.label} ${last.ms}ms${last.longTasks ? ` · ${last.longTasks} long task${last.longTasks === 1 ? "" : "s"} · worst ${last.worst}ms` : " · nothing blocked"}` : "do something"}
        </span>
        <button onClick={() => void copy()} className="shrink-0 rounded border border-line px-1.5 py-0.5 text-ink" data-testid="feel-copy">
          {copied ? "Copied" : "Copy"}
        </button>
        <textarea id="feel-report" readOnly data-testid="feel-report" value={feelReport(device())} className="pointer-events-none absolute h-0 w-0 opacity-0" aria-hidden="true" />
      </div>
    </div>
  );
}
