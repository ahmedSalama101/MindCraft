"use client";
import { useState } from "react";
import { AIError, hasKey, type AIConfig } from "@/lib/ai";
import { completeFor } from "@/lib/ai-models";
import { approxTokens, providerName, sentLine } from "@/lib/answer";
import { DUPLICATE_LIMITS, MERGE_SYSTEM, findDuplicates, mergeRequest, similarityPercent, titleOf, type DuplicatePair } from "@/lib/duplicates";
import { renderMarkdown } from "@/lib/markdown";
import type { Note } from "@/lib/notes";

/** Finding near-duplicates, and the merge that is only ever proposed.
 *
 *  The scan is local: the app compares word runs it already holds and sends nothing. A merge is one request
 *  about one pair, made only when the person asks for that pair, and what comes back is an editable box. The
 *  merged note is created only after a confirmation that names it and both originals, and that approval
 *  covers that pair alone: the next pair is asked about separately, and the originals are only moved to the
 *  Trash if the person says so afterwards, for this pair, with their own confirmation.
 */
/** The question this panel asks, in the app's own dialog. Declared here so each question carries its own
 *  heading: a merge and a move to the Trash are two decisions, and neither may be mistaken for the other. */
export type MergeConfirm = { title: string; message: string; confirmLabel?: string; destructive?: boolean };

export default function DuplicatesPanel({ notes, cfg, onSetup, createNote, onTrashNote, confirm, onNotice }: {
  notes: Note[];
  cfg: AIConfig;
  onSetup: () => void;
  /** Creates the merged note without leaving this screen, so the offer to clear the originals survives the
   *  save instead of being replaced by the new note. */
  createNote: (title: string, content: string) => void;
  onTrashNote: (id: string) => void;
  confirm: (request: MergeConfirm) => Promise<boolean>;
  onNotice?: (text: string) => void;
}) {
  const [found, setFound] = useState<DuplicatePair[] | null>(null);
  const [scanning, setScanning] = useState(false);
  const [merge, setMerge] = useState<{ pair: DuplicatePair; text: string; chars: number } | null>(null);
  const [proposing, setProposing] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [saved, setSaved] = useState<{ pair: DuplicatePair; title: string } | null>(null);
  const [err, setErr] = useState("");
  const keyed = hasKey(cfg);
  const provider = providerName(cfg);

  const scan = () => {
    setScanning(true); setErr(""); setMerge(null); setSaved(null);
    // One tick, so the screen can say it is working before the comparison holds the thread. The scan is
    // local and bounded; it is not a request.
    setTimeout(() => {
      try {
        setFound(findDuplicates(notes));
      } catch {
        setErr("Couldn't compare the notes on this device.");
        setFound([]);
      }
      setScanning(false);
    }, 0);
  };

  const propose = async (pair: DuplicatePair) => {
    if (busy || !keyed) return;
    setBusy(true); setProposing(`${pair.a.id}:${pair.b.id}`); setErr(""); setSaved(null); setMerge(null);
    try {
      const request = mergeRequest(pair.a, pair.b);
      const { text } = await completeFor("duplicates", cfg, MERGE_SYSTEM, [{ role: "user", content: request }]);
      setMerge({ pair, text: text.replace(/^```(?:markdown|md)?\n|\n```$/g, ""), chars: request.length });
    } catch (e) {
      setErr(e instanceof AIError ? e.message : "Something went wrong.");
    }
    setBusy(false); setProposing(null);
  };

  const save = async () => {
    if (!merge || busy) return;
    const title = titleOf(merge.text, merge.pair.a.title);
    const yes = await confirm({
      title: "Create the merged note?",
      message: `“${title}” will be created from “${merge.pair.a.title}” and “${merge.pair.b.title}”. Both originals stay exactly where they are.`,
      confirmLabel: "Create merged note",
    });
    if (!yes) return;
    createNote(title, merge.text);
    setSaved({ pair: merge.pair, title });
    setMerge(null);
    onNotice?.(`Saved “${title}”. Both originals are still in your notes.`);
  };

  const trashBoth = async () => {
    if (!saved) return;
    const yes = await confirm({
      title: "Move both originals to Trash?",
      message: `“${saved.pair.a.title}” and “${saved.pair.b.title}” will move to the Trash, where they can be restored. “${saved.title}” is kept.`,
      confirmLabel: "Move both to Trash",
      destructive: true,
    });
    if (!yes) return;
    onTrashNote(saved.pair.a.id);
    onTrashNote(saved.pair.b.id);
    setFound((list) => (list ?? []).filter((pair) => pair !== saved.pair));
    setSaved(null);
  };

  return (
    <div className="min-h-0 flex-1 space-y-3 overflow-auto px-4 pb-6">
      <div className="rounded-xl bg-panel p-3 text-sm">
        <p className="text-dim">
          Notes that say the same thing are compared on this device. Finding them sends nothing, and nothing
          is merged until you approve that one merge.
        </p>
        <button onClick={scan} disabled={scanning} className="mt-3 w-full rounded-xl bg-accent px-4 py-3 font-medium text-black disabled:opacity-40">
          {scanning ? "Comparing your notes…" : found ? "Look again" : "Find near-duplicates"}
        </button>
      </div>

      {err && <p className="rounded-lg bg-red-950 p-3 text-sm text-red-300">{err}</p>}

      {found && found.length === 0 && (
        <p className="rounded-xl bg-panel p-3 text-sm text-dim" role="status">No two notes look like the same note. Nothing to merge.</p>
      )}

      {found && found.map((pair) => (
        <div key={`${pair.a.id}:${pair.b.id}`} className="rounded-xl bg-panel p-3 text-sm">
          <div className="flex items-baseline justify-between gap-2">
            <span className="min-w-0 truncate" dir="auto">{pair.a.title} <span className="text-dim">↔</span> {pair.b.title}</span>
            <span className="shrink-0 text-xs text-dim">{similarityPercent(pair.score)} alike</span>
          </div>
          {pair.shared.length > 0 && <p className="mt-1 truncate text-xs text-dim">shared: {pair.shared.join(", ")}</p>}
          {!keyed ? (
            <p className="mt-2 text-xs text-dim">A merge proposal needs an API key. <button className="text-accent" onClick={onSetup}>Open AI settings</button></p>
          ) : (
            <button onClick={() => void propose(pair)} disabled={busy} className="mt-2 rounded-lg bg-line px-3 py-2 text-sm text-accent disabled:opacity-40">
              {proposing === `${pair.a.id}:${pair.b.id}` ? "Writing a merge…" : "Propose a merge"}
            </button>
          )}
        </div>
      ))}

      {merge && (
        <div className="rounded-xl bg-panel p-3">
          <div className="mb-1 flex items-baseline justify-between gap-2 text-xs text-dim">
            <span>Proposed merge · {merge.pair.a.title} + {merge.pair.b.title}</span>
            <span>{sentLine(2, merge.chars, provider)}</span>
          </div>
          <textarea
            value={merge.text}
            dir="auto"
            rows={10}
            onChange={(e) => setMerge({ ...merge, text: e.target.value })}
            className="w-full rounded-lg border border-line bg-bg px-3 py-2 text-[15px]"
          />
          <details className="mt-1">
            <summary className="cursor-pointer text-xs text-dim">Preview as it will read</summary>
            <div className="prose-md mt-2 text-[15px]" dir="auto" dangerouslySetInnerHTML={{ __html: renderMarkdown(merge.text, notes) }} />
          </details>
          <div className="mt-3 flex gap-2">
            <button onClick={() => void save()} disabled={!merge.text.trim()} className="flex-1 rounded-lg bg-accent px-3 py-2.5 text-sm font-medium text-black disabled:opacity-40">Create merged note…</button>
            <button onClick={() => setMerge(null)} className="rounded-lg bg-line px-3 py-2.5 text-sm">Discard</button>
          </div>
          <p className="mt-2 text-[11px] text-dim">Nothing is merged until you approve it, and this approval covers this pair only.</p>
        </div>
      )}

      {saved && (
        <div className="rounded-xl bg-panel p-3 text-sm">
          <p>Saved “{saved.title}”. Both originals are still in your notes.</p>
          <div className="mt-2 flex gap-2">
            <button onClick={() => void trashBoth()} className="rounded-lg bg-line px-3 py-2 text-sm text-red-400">Move both to Trash…</button>
            <button onClick={() => setSaved(null)} className="rounded-lg bg-line px-3 py-2 text-sm">Keep both</button>
          </div>
        </div>
      )}

      <p className="text-[11px] text-dim">
        A merge request carries at most {DUPLICATE_LIMITS.maxNoteChars.toLocaleString()} characters of each note, about{" "}
        {approxTokens(DUPLICATE_LIMITS.maxNoteChars * 2).toLocaleString()} tokens.
      </p>
    </div>
  );
}
