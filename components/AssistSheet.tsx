"use client";
import { useMemo, useState } from "react";
import { AIConfig, AIError, complete, featureOn, hasKey } from "@/lib/ai";
import { Note } from "@/lib/notes";
import { related } from "@/lib/retrieval";
import { renderMarkdown } from "@/lib/markdown";
import { seenOf, type AssistSeen } from "@/lib/assist";
import dynamic from "next/dynamic";

/** Loaded when a note's tools are opened: tags and translation are off until turned on, and their code is
 *  not part of the bundle that draws the note list. */
const TagSuggest = dynamic(() => import("./NoteExtras").then((m) => m.TagSuggest), { ssr: false });
const TranslateNote = dynamic(() => import("./NoteExtras").then((m) => m.TranslateNote), { ssr: false });

const SUM = "You summarize the user's note faithfully. Reply in the note's language. 3 to 6 short bullet points of Markdown, no preamble. Do not add facts that are not in the note.";
const TASKS = "Extract concrete action items from the user's note. Reply only with a Markdown checklist, one '- [ ] ' line per task, in the note's language. If there are no tasks, reply exactly: NO_TASKS";

export default function AssistSheet({ note, notes, cfg, onSetup, onClose, onInsert, onLink, createNote, onNotice, inline = false }: {
  inline?: boolean;
  note: Note; notes: Note[]; cfg: AIConfig; onSetup: () => void; onClose: () => void;
  onInsert: (text: string, where: "top" | "end", seen: AssistSeen) => Promise<{ ok: boolean; reason?: string }>; onLink: (title: string) => void;
  /** Saving a proposal as a new note, and saying that it happened. Both are the person's action, not the
   *  sheet's: nothing here writes to a note on its own. */
  createNote: (title: string, content: string) => void;
  onNotice?: (text: string) => void;
}) {
  const [out, setOut] = useState<{ kind: "sum" | "tasks"; text: string; seen: AssistSeen } | null>(null);
  const [applying, setApplying] = useState(false);
  const [err, setErr] = useState("");
  const [busy, setBusy] = useState<"" | "sum" | "tasks">("");
  const [added, setAdded] = useState<Set<string>>(new Set());
  const summaries = featureOn(cfg, "summarize"), tasks = featureOn(cfg, "tasks"), showRelated = featureOn(cfg, "related");
  const tagsOn = featureOn(cfg, "tags"), translateOn = featureOn(cfg, "translate");
  const rel = useMemo(() => showRelated ? related(notes, note) : [], [notes, note, showRelated]);
  const keyed = hasKey(cfg);

  const run = async (kind: "sum" | "tasks") => {
    if (!keyed || !(kind === "sum" ? summaries : tasks) || busy) return;
    if (!note.content.trim()) { setErr("This note is empty."); return; }
    setBusy(kind); setErr(""); setOut(null);
    try {
      const t = await complete(cfg, kind === "sum" ? SUM : TASKS, [{ role: "user", content: `${note.title}\n\n${note.content.slice(0, 12000)}` }]);
      if (kind === "tasks" && t.trim() === "NO_TASKS") setErr("No tasks found in this note.");
      else setOut({ kind, text: t, seen: seenOf(note) });
    } catch (e) { setErr(e instanceof AIError ? e.message : "Something went wrong."); }
    setBusy("");
  };

  const tools = <div className={inline ? "rounded-xl bg-panel p-3" : "motion-rise safe-b max-h-[85dvh] w-full overflow-auto rounded-t-2xl bg-panel p-4 pb-[max(1rem,var(--safe-bottom))] md:max-w-lg md:rounded-2xl"} onClick={(e) => e.stopPropagation()}>
        {!inline && <div className="mb-3 flex items-center justify-between"><h3 className="font-semibold">AI for “{note.title}”</h3><button onClick={onClose} className="rounded-md px-3 py-1 text-xl text-dim">×</button></div>}

        {!summaries && !tasks && !showRelated && !tagsOn && !translateOn && <p className="text-sm text-dim">Note actions are off. <button className="text-accent" onClick={onSetup}>Open AI settings</button></p>}
        {(summaries || tasks) && (!keyed ? (
          <div className="mb-4 rounded-xl bg-bg p-3 text-sm"><p className="mb-2 text-dim">{showRelated ? "Summaries and tasks need an API key. Related notes below work without one." : "Summaries and tasks need an API key."}</p><button onClick={onSetup} className="rounded-lg bg-accent px-4 py-2 font-medium text-black">Set up AI</button></div>
        ) : (
          <div className="mb-3 flex gap-2">
            {summaries && <button disabled={!!busy} onClick={() => run("sum")} className="flex-1 rounded-lg bg-accent px-3 py-3 text-sm font-medium text-black disabled:opacity-50">{busy === "sum" ? "Summarizing…" : "Summarize"}</button>}
            {tasks && <button disabled={!!busy} onClick={() => run("tasks")} className="flex-1 rounded-lg bg-line px-3 py-3 text-sm disabled:opacity-50">{busy === "tasks" ? "Finding tasks…" : "Make tasks"}</button>}
          </div>
        ))}
        {err && <p className="mb-3 rounded-lg bg-red-950 p-3 text-sm text-red-300">{err}</p>}
        {out && (
          <div className="mb-4 rounded-xl bg-bg p-3">
            <div className="prose-md text-[15px]" dir="auto" dangerouslySetInnerHTML={{ __html: renderMarkdown(out.text, notes) }} />
            <div className="mt-3 flex gap-2">
              <button
                disabled={applying}
                onClick={async () => {
                  setApplying(true); setErr("");
                  const res = await onInsert(out.kind === "sum" ? `> **Summary**\n${out.text.split("\n").map((l) => `> ${l}`).join("\n")}\n\n` : `\n\n## Tasks\n${out.text}\n`, out.kind === "sum" ? "top" : "end", out.seen);
                  setApplying(false);
                  if (res.ok) onClose(); else setErr(res.reason ?? "Nothing was applied.");
                }}
                className="flex-1 rounded-lg bg-accent px-3 py-2.5 text-sm font-medium text-black disabled:opacity-50">{applying ? "Adding…" : out.kind === "sum" ? "Insert at top" : "Add to note"}</button>
              <button onClick={() => navigator.clipboard?.writeText(out.text)} className="rounded-lg bg-line px-3 py-2.5 text-sm">Copy</button>
            </div>
          </div>
        )}

        {tagsOn && <div className="mb-4 border-t border-line pt-3">
          <TagSuggest note={note} notes={notes} cfg={cfg} onSetup={onSetup} onInsert={onInsert} createNote={createNote} onNotice={onNotice} />
        </div>}

        {translateOn && <div className="mb-4 border-t border-line pt-3">
          <TranslateNote note={note} notes={notes} cfg={cfg} onSetup={onSetup} createNote={createNote} onNotice={onNotice} />
        </div>}

        {showRelated && <><div className="text-xs uppercase tracking-wide text-dim">Related notes you have not linked</div>
        {rel.length === 0 && <p className="py-2 text-sm text-dim">Nothing similar found yet. Write more notes and related ones show up here.</p>}
        {rel.map((r) => (
          <div key={r.note.id} className="flex items-center gap-2 border-b border-line py-2 last:border-0">
            <div className="min-w-0 flex-1"><div className="truncate text-[15px]" dir="auto">{r.note.title}</div><div className="truncate text-xs text-dim">shared: {r.shared.join(", ")}</div></div>
            <button disabled={added.has(r.note.id)} onClick={() => { onLink(r.note.title); setAdded(new Set(added).add(r.note.id)); }} className="shrink-0 rounded-lg bg-line px-3 py-2 text-sm text-accent disabled:opacity-50">{added.has(r.note.id) ? "Linked" : "Link"}</button>
          </div>
        ))}</>}
      </div>;
  // Two layers, two speeds: the dimmed backdrop fades in while the sheet itself rises the short distance
  // it needs to read as "arriving" rather than "already there". The inline form gets the rise alone,
  // because it is part of the panel it sits in and there is no backdrop to fade.
  return inline ? tools : <div className="motion-in fixed inset-0 z-30 flex items-end bg-black/60 md:items-center md:justify-center" onClick={onClose}>{tools}</div>;
}
