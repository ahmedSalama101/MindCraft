"use client";
import { useState } from "react";
import { AIError, hasKey, type AIConfig } from "@/lib/ai";
import { completeFor } from "@/lib/ai-models";
import { providerName, sentLine } from "@/lib/answer";
import { parseTagSuggestions, tagRequest, tagsLine, TAG_SYSTEM } from "@/lib/auto-tags";
import { seenOf, type AssistSeen } from "@/lib/assist";
import { renderMarkdown } from "@/lib/markdown";
import type { Note } from "@/lib/notes";
import { noteTags, tagsIn } from "@/lib/tags";
import { LANGUAGE_LABEL, targetFor, translationRefusal, translationRequest, translationSystem } from "@/lib/translate";
import { titleOf } from "@/lib/duplicates";

type Base = {
  note: Note;
  notes: Note[];
  cfg: AIConfig;
  onSetup: () => void;
  createNote: (title: string, content: string) => void;
  onNotice?: (text: string) => void;
};

const action = "rounded-lg bg-line px-3 py-2 text-sm disabled:opacity-40";

/** Suggested tags for one note.
 *
 *  A suggestion is a proposal with a button: the names arrive, the person unchecks any they do not want, and
 *  only the ones left ticked are written into the note's own `tags` property, beside the tags it already has.
 *  One tag list per note: the row in the properties block is that list, and it can be edited or removed there
 *  like any property he typed. The write goes through the same unchanged-note check as every other AI edit,
 *  so a note edited in another tab while the model was answering is left alone rather than tagged with names
 *  chosen for text that has moved. */
export function TagSuggest({ note, cfg, onSetup, onTags, onNotice }: Base & {
  /** Writes the names into the note's own tags property, merged with what is already there. */
  onTags: (tags: string[], seen: AssistSeen) => Promise<{ ok: boolean; reason?: string }>;
}) {
  const [busy, setBusy] = useState(false);
  const [names, setNames] = useState<string[] | null>(null);
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [seen, setSeen] = useState<AssistSeen | null>(null);
  const [err, setErr] = useState("");
  const [applying, setApplying] = useState(false);
  const keyed = hasKey(cfg);

  const suggest = async () => {
    if (busy || !keyed) return;
    if (!note.content.trim()) { setErr("This note is empty."); return; }
    setBusy(true); setErr(""); setNames(null);
    try {
      const request = tagRequest(note);
      const { text: reply } = await completeFor("tags", cfg, TAG_SYSTEM, [{ role: "user", content: request }]);
      const suggestions = parseTagSuggestions(reply, noteTags(note));
      setNames(suggestions);
      setPicked(new Set(suggestions));
      setSeen(seenOf(note));
      if (!suggestions.length) setErr("No tag came back for this note.");
    } catch (e) {
      setErr(e instanceof AIError ? e.message : "Something went wrong.");
    }
    setBusy(false);
  };

  const add = async () => {
    if (!seen || !picked.size) return;
    const have = new Set(noteTags(note));
    const fresh = [...picked].filter((tag) => !have.has(tag));
    if (!fresh.length) { setErr("Those tags are already on this note."); return; }
    setApplying(true); setErr("");
    const result = await onTags(fresh, seen);
    setApplying(false);
    if (!result.ok) { setErr(result.reason ?? "Nothing was applied."); return; }
    onNotice?.(`Added ${tagsLine(fresh)}.`);
    setNames(null); setPicked(new Set()); setSeen(null);
  };

  if (!keyed) return <p className="text-xs text-dim">Tag suggestions need an API key. <button className="text-accent" onClick={onSetup}>Open AI settings</button></p>;

  return (
    <div>
      <div className="flex items-center justify-between gap-2">
        <span className="text-xs uppercase tracking-wide text-dim">Tags</span>
        <button disabled={busy} onClick={() => void suggest()} className={action}>{busy ? "Thinking…" : names ? "Suggest again" : "Suggest tags"}</button>
      </div>
      {names && names.length > 0 && (
        <div className="mt-2">
          <div className="flex flex-wrap gap-1.5">
            {names.map((tag) => (
              <label key={tag} className="flex items-center gap-1.5 rounded-full bg-line px-2.5 py-1 text-xs">
                <input
                  type="checkbox"
                  checked={picked.has(tag)}
                  onChange={() => setPicked((old) => { const next = new Set(old); if (next.has(tag)) next.delete(tag); else next.add(tag); return next; })}
                  className="accent-[#a78bfa]"
                />
                <span dir="auto">#{tag}</span>
              </label>
            ))}
          </div>
          <button disabled={applying || !picked.size} onClick={() => void add()} className="mt-2 rounded-lg bg-accent px-3 py-2 text-sm font-medium text-black disabled:opacity-40">
            {applying ? "Adding…" : `Add ${picked.size} ${picked.size === 1 ? "tag" : "tags"}`}
          </button>
        </div>
      )}
      {err && <p className="mt-2 text-xs text-dim">{err}</p>}
    </div>
  );
}

/** One-click translation of the note into the other language.
 *
 *  The direction is read from the note, and the button says it, so there is nothing to choose before the one
 *  tap. What comes back is a second text: it is saved as a new note or copied, and the note it was made from
 *  is never rewritten. */
export function TranslateNote({ note, notes, cfg, onSetup, createNote, onNotice }: Base) {
  const [busy, setBusy] = useState(false);
  const [out, setOut] = useState<{ text: string; chars: number } | null>(null);
  const [err, setErr] = useState("");
  const target = targetFor(note);
  const keyed = hasKey(cfg);

  const run = async () => {
    if (busy || !keyed || !target) return;
    setBusy(true); setErr(""); setOut(null);
    try {
      const request = translationRequest(note, target);
      const { text } = await completeFor("translate", cfg, translationSystem(target), [{ role: "user", content: request }]);
      setOut({ text: text.replace(/^```(?:markdown|md)?\n|\n```$/g, ""), chars: request.length });
    } catch (e) {
      setErr(e instanceof AIError ? e.message : "Something went wrong.");
    }
    setBusy(false);
  };

  if (!target) return <p className="text-xs text-dim">This note has no text to translate.</p>;
  const refusal = translationRefusal(note);
  if (refusal) return <p className="text-xs text-dim">{refusal}</p>;
  if (!keyed) return <p className="text-xs text-dim">Translation needs an API key. <button className="text-accent" onClick={onSetup}>Open AI settings</button></p>;

  return (
    <div>
      <div className="flex items-center justify-between gap-2">
        <span className="text-xs uppercase tracking-wide text-dim">Translation</span>
        <button disabled={busy} onClick={() => void run()} className={action}>{busy ? "Translating…" : `Translate to ${LANGUAGE_LABEL[target]}`}</button>
      </div>
      {err && <p className="mt-2 text-xs text-dim">{err}</p>}
      {out && (
        <div className="mt-2 rounded-lg bg-bg p-3">
          <div className="max-h-64 overflow-auto prose-md text-[15px]" dir="auto" dangerouslySetInnerHTML={{ __html: renderMarkdown(out.text, notes) }} />
          <div className="mt-2 flex gap-2">
            <button
              onClick={() => {
                createNote(titleOf(out.text, `${note.title} (${LANGUAGE_LABEL[target]})`), out.text);
                onNotice?.(`Saved the ${LANGUAGE_LABEL[target]} version as a new note.`);
                setOut(null);
              }}
              className="flex-1 rounded-lg bg-accent px-3 py-2.5 text-sm font-medium text-black"
            >Save as new note</button>
            <button onClick={() => { void navigator.clipboard?.writeText(out.text); onNotice?.("Translation copied."); }} className={action}>Copy</button>
            <button onClick={() => setOut(null)} className={action}>Discard</button>
          </div>
          <p className="mt-2 text-[11px] text-dim">{sentLine(1, out.chars, providerName(cfg))}</p>
        </div>
      )}
    </div>
  );
}
