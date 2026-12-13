"use client";
import { useState } from "react";
import { AIConfig, AIError, featureOn, hasKey } from "@/lib/ai";
import { completeFor } from "@/lib/ai-models";
import { SELECTION_ACTIONS, selectionMessages, selectionProblem, selectionSystem, type SelectionAction } from "@/lib/selection-actions";

/** The editor acting on the words a person has selected.
 *
 *  It appears under the note only while text is selected, and only when the person has turned "Act on a
 *  selection" on in AI settings: the switch ships off, so nothing here runs until he asks for it. What comes
 *  back is shown as a suggestion with its own Replace and Copy buttons - the note is never edited on the
 *  model's word, and nothing is written until he presses Replace. */
export default function SelectionActions({ text, cfg, onSetup, onReplace, onClose }: {
  text: string;
  cfg: AIConfig;
  onSetup: () => void;
  /** Applies the result over the selection, through the note's guarded edit path. */
  onReplace: (result: string) => Promise<{ ok: boolean; reason?: string }>;
  onClose: () => void;
}) {
  const [busy, setBusy] = useState<SelectionAction | "">("");
  const [out, setOut] = useState<{ action: SelectionAction; text: string } | null>(null);
  const [err, setErr] = useState("");
  const [applying, setApplying] = useState(false);
  if (!featureOn(cfg, "selection")) return null;

  const problem = selectionProblem(text);
  const keyed = hasKey(cfg);

  const run = async (action: SelectionAction) => {
    if (!keyed || busy || problem) return;
    setBusy(action);
    setErr("");
    setOut(null);
    try {
      const { text: result } = await completeFor("selection", cfg, selectionSystem(action), selectionMessages(action, text));
      if (!result.trim()) setErr("The AI sent back nothing for this selection.");
      else setOut({ action, text: result.trim() });
    } catch (e) {
      setErr(e instanceof AIError ? e.message : "Something went wrong.");
    }
    setBusy("");
  };

  const replace = async () => {
    if (!out) return;
    setApplying(true);
    setErr("");
    const res = await onReplace(out.text);
    setApplying(false);
    if (res.ok) onClose();
    else setErr(res.reason ?? "Nothing was applied.");
  };

  return (
    <div className="mb-[var(--island-clearance)] shrink-0 border-t border-line bg-panel px-3 py-2" data-selection-actions>
      <div className="flex items-center gap-2">
        <span className="min-w-0 flex-1 truncate text-xs text-dim">Selection · {text.trim().length} characters</span>
        {problem ? (
          <span className="text-xs text-dim">{problem}</span>
        ) : !keyed ? (
          <button onClick={onSetup} className="rounded-lg bg-line px-3 py-1.5 text-sm">Set up AI</button>
        ) : (
          (Object.keys(SELECTION_ACTIONS) as SelectionAction[]).map((action) => (
            <button
              key={action}
              disabled={!!busy || applying}
              onClick={() => void run(action)}
              className="rounded-lg bg-line px-3 py-1.5 text-sm disabled:opacity-50"
            >
              {busy === action ? "Working…" : SELECTION_ACTIONS[action].label}
            </button>
          ))
        )}
        <button onClick={onClose} aria-label="Close selection actions" className="rounded-md px-2 py-1 text-lg leading-none text-dim">×</button>
      </div>

      {!problem && !keyed && <p className="mt-1 text-xs text-dim">Summarize and Shorten need an API key. Nothing has been sent.</p>}
      {err && <p role="alert" className="mt-2 rounded-lg bg-red-950 p-2 text-sm text-red-300">{err}</p>}
      {out && (
        <div className="mt-2 rounded-lg bg-bg p-2">
          <p className="whitespace-pre-wrap text-[15px]" dir="auto">{out.text}</p>
          <div className="mt-2 flex gap-2">
            <button onClick={() => void replace()} disabled={applying} className="rounded-lg bg-accent px-3 py-1.5 text-sm font-medium text-black disabled:opacity-50">
              {applying ? "Replacing…" : "Replace selection"}
            </button>
            <button onClick={() => void navigator.clipboard?.writeText(out.text)} className="rounded-lg bg-line px-3 py-1.5 text-sm">Copy</button>
          </div>
        </div>
      )}
    </div>
  );
}
