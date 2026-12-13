"use client";
import { useMemo, useState } from "react";
import { AIError, hasKey, type AIConfig } from "@/lib/ai";
import { completeFor } from "@/lib/ai-models";
import { sentLine } from "@/lib/answer";
import { formatDay } from "@/lib/dates";
import { renderMarkdown } from "@/lib/markdown";
import type { Note } from "@/lib/notes";
import { REVIEW_SYSTEM, planReview } from "@/lib/review";
import { providerName } from "@/lib/answer";

/** The weekly review screen.
 *
 *  Everything on it before the button is local: which notes the week holds, which tasks are still open, and
 *  what the request would cost. The button is the only thing that sends, and what it sends is the bounded
 *  excerpt the plan built. The review it gets back is shown, copied or saved as a new note; no existing note
 *  is touched, and closing the panel throws the draft away like any other unsent answer.
 */
export default function WeeklyReview({ notes, cfg, onSetup, createNote, onNotice }: {
  notes: Note[];
  cfg: AIConfig;
  onSetup: () => void;
  createNote: (title: string, content: string) => void;
  onNotice?: (text: string) => void;
}) {
  // The window is fixed when the screen opens: a review that silently slid forward while it sat open would
  // cover a different week than the one it named.
  const [now] = useState(() => Date.now());
  const plan = useMemo(() => planReview(notes, now), [notes, now]);
  const [busy, setBusy] = useState(false);
  const [out, setOut] = useState<{ text: string; chars: number; notes: number } | null>(null);
  const [err, setErr] = useState("");
  const keyed = hasKey(cfg);
  const provider = providerName(cfg);
  const taskCount = plan.tasks.length;

  const run = async () => {
    if (busy || !keyed || !plan.prompt) return;
    setBusy(true); setErr(""); setOut(null);
    try {
      const { text } = await completeFor("weekly", cfg, REVIEW_SYSTEM, [{ role: "user", content: plan.prompt }]);
      setOut({ text, chars: plan.chars, notes: plan.sources.length });
    } catch (e) {
      setErr(e instanceof AIError ? e.message : "Something went wrong.");
    }
    setBusy(false);
  };

  if (!keyed) {
    return (
      <div className="m-4 rounded-xl bg-panel p-4 text-sm">
        <div className="mb-1 font-semibold">A weekly review needs an API key</div>
        <p className="mb-3 text-dim">The review is written from the notes you wrote this week. Nothing is sent until you ask for it.</p>
        <button onClick={onSetup} className="rounded-lg bg-accent px-4 py-2.5 font-medium text-black">Set up AI</button>
      </div>
    );
  }

  return (
    <div className="min-h-0 flex-1 space-y-3 overflow-auto px-4 pb-6">
      <div className="rounded-xl bg-panel p-3 text-sm">
        <div className="font-medium">
          <bdi>{formatDay(plan.from)}</bdi> to <bdi>{formatDay(plan.to)}</bdi>
        </div>
        <p className="mt-1 text-dim" role="status">
          {plan.sources.length === 0
            ? "Nothing was written this week yet."
            : `${plan.sources.length} ${plan.sources.length === 1 ? "note" : "notes"} written this week, ${taskCount} ${taskCount === 1 ? "task" : "tasks"} still open.`}
        </p>
        {plan.skipped > 0 && (
          <p className="mt-1 text-xs text-dim">{plan.skipped} more {plan.skipped === 1 ? "note was" : "notes were"} left out to keep the request small.</p>
        )}
        {plan.sources.length > 0 && (
          // "Will send", not "Sent": this line is the offer, and the receipt under the review says what the
          // request actually carried. Saying the same thing in the same words in both places would make the
          // first one read as a report of something that has not happened yet.
          <p className="mt-1 text-xs text-dim" data-testid="review-cost">{sentLine(plan.sources.length, plan.chars, provider).replace(/^Sent /, "Will send ")}</p>
        )}
        <button
          onClick={() => void run()}
          disabled={busy || !plan.prompt}
          className="mt-3 w-full rounded-xl bg-accent px-4 py-3 font-medium text-black disabled:opacity-40"
        >{busy ? "Writing the review…" : "Write this week's review"}</button>
      </div>

      {err && <p className="rounded-lg bg-red-950 p-3 text-sm text-red-300">{err}</p>}

      {out && (
        <div className="rounded-xl bg-panel p-3">
          <div className="prose-md text-[15px]" dir="auto" dangerouslySetInnerHTML={{ __html: renderMarkdown(out.text, notes) }} />
          <div className="mt-3 flex gap-2">
            <button
              onClick={() => {
                createNote("Weekly review", out.text);
                onNotice?.("Saved the review as a new note.");
                setOut(null);
              }}
              className="flex-1 rounded-lg bg-accent px-3 py-2.5 text-sm font-medium text-black"
            >Save as new note</button>
            <button
              onClick={() => { void navigator.clipboard?.writeText(out.text); onNotice?.("Review copied."); }}
              className="rounded-lg bg-line px-3 py-2.5 text-sm"
            >Copy</button>
            <button onClick={() => setOut(null)} className="rounded-lg bg-line px-3 py-2.5 text-sm">Discard</button>
          </div>
          <p className="mt-2 text-[11px] text-dim">{sentLine(out.notes, out.chars, provider)}</p>
        </div>
      )}
    </div>
  );
}
