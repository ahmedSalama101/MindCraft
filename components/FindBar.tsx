"use client";
import { useMemo, useState } from "react";
import type { Note } from "@/lib/notes";
import {
  caretFor, currentOf, initialFind, matchesOf, openFind, optionsOf, step, summary, toggleCase,
  toggleWholeWord, withQuery, withReplacement,
} from "@/lib/editor/find-state";
import { describePlan, planAcrossNotes, replaceAll } from "@/lib/editor/replace";
import { replaceAllInNote, replaceInNote } from "@/lib/commands/note-commands";
import type { CommandCall } from "@/lib/commands/types";
import { Icon } from "./Icon";

type Props = {
  /** The note the bar is open over. Its body is what is searched and what the replace buttons change. */
  note: Note;
  /** Every note, so a replace across notes can name what it will change. */
  notes?: Note[];
  /** Puts the caret on the current match. */
  onSelect?: (range: { start: number; end: number }) => void;
  /** Writes new bodies for other notes. Absent means the cross-note button is not offered at all, rather
   *  than offered and doing nothing. */
  onReplaceAcross?: (changes: { noteId: string; content: string }[]) => void;
  /** Runs a command through the command layer. The replace row is only rendered when this is present:
   *  there is deliberately no path that writes a note body directly from here, because such a path would
   *  be invisible the day a command history exists, and a replace that skips the history is a replace that
   *  cannot be undone. Absent means this bar finds and does not replace. */
  onRun?: (call: CommandCall) => void;
  onClose: () => void;
};

/** Find and replace over one note, with the cross-note replace behind a confirmation that names the notes
 *  and the counts.
 *
 *  The bar holds no state that matters: `find-state.ts` owns what is current and what "3 of 12" says, and
 *  `replace.ts` owns the splice, so the only things here are the fields and the buttons. Everything it
 *  writes goes out through `onApply`, which means a replace is undoable exactly like a keystroke.
 */
export default function FindBar({ note, notes = [], onSelect, onReplaceAcross, onRun, onClose }: Props) {
  const [find, setFind] = useState(() => openFind(initialFind));

  const current = currentOf(find, note.content);
  const count = matchesOf(find, note.content).length;
  const plan = useMemo(
    () => (onReplaceAcross ? planAcrossNotes(notes.filter((n) => n.id !== note.id), find.query, optionsOf(find)) : { total: 0, notes: [] as { id: string; title: string; count: number }[] }),
    [onReplaceAcross, notes, note.id, find]
  );

  const go = (delta: number) => {
    const next = step(find, note.content, delta);
    setFind(next);
    const range = caretFor(next, note.content);
    if (range) onSelect?.(range);
  };

  const doReplace = () => {
    if (!onRun || !current) return;
    onRun(replaceInNote({
      noteId: note.id, query: find.query, replacement: find.replacement,
      offset: current.start, caseSensitive: find.caseSensitive, wholeWord: find.wholeWord,
    }));
    setFind((s) => ({ ...s, current: Math.min(s.current, Math.max(count - 1, 0)) }));
  };

  const doReplaceAll = () => {
    if (!onRun) return;
    onRun(replaceAllInNote({
      noteId: note.id, query: find.query, replacement: find.replacement,
      caseSensitive: find.caseSensitive, wholeWord: find.wholeWord,
    }));
  };

  const doReplaceAcross = () => {
    if (!onReplaceAcross || !plan.total) return;
    if (!confirm(describePlan(plan))) return;
    const changes: { noteId: string; content: string }[] = [];
    for (const change of plan.notes) {
      const source = notes.find((n) => n.id === change.id);
      if (!source) continue;
      changes.push({ noteId: change.id, content: replaceAll(source.content, find.query, find.replacement, optionsOf(find)).text });
    }
    if (changes.length) onReplaceAcross(changes);
  };

  const field = "min-w-0 flex-1 rounded-md border border-line-strong bg-bg px-2 py-1.5 text-sm outline-none";
  const button = "flex min-h-11 min-w-11 shrink-0 items-center justify-center rounded-md border border-line-strong bg-panel px-2 py-1.5 text-sm active:bg-line disabled:opacity-40";

  return (
    <div className="border-b border-line bg-panel px-2 py-2" role="search" aria-label="Find and replace">
      <div className="flex items-center gap-1">
        <input
          autoFocus value={find.query} dir="auto" aria-label="Find" placeholder="Find in this note"
          onChange={(e) => setFind(withQuery(find, e.target.value))}
          onKeyDown={(e) => {
            if (e.key === "Enter") { e.preventDefault(); go(e.shiftKey ? -1 : 1); }
            if (e.key === "Escape") { e.preventDefault(); onClose(); }
          }}
          className={field}
        />
        <span className="shrink-0 px-1 text-xs text-dim" aria-live="polite">{summary(find, note.content)}</span>
        <button className={button} aria-label="Previous match" disabled={!count} onClick={() => go(-1)}><Icon name="chevron-up" size={16} /></button>
        <button className={button} aria-label="Next match" disabled={!count} onClick={() => go(1)}><Icon name="chevron-down" size={16} /></button>
        <button className={button} aria-label="Close find" onClick={onClose}><Icon name="close" size={16} /></button>
      </div>
      {onRun && (
      <div className="mt-1 flex items-center gap-1">
        <input
          value={find.replacement} dir="auto" aria-label="Replace with" placeholder="Replace with"
          onChange={(e) => setFind(withReplacement(find, e.target.value))}
          onKeyDown={(e) => { if (e.key === "Escape") { e.preventDefault(); onClose(); } }}
          className={field}
        />
        <button className={button} disabled={!current} onClick={doReplace}>Replace</button>
        <button className={button} disabled={!count} onClick={doReplaceAll}>Replace all</button>
        {onReplaceAcross && (
          <button className={button} disabled={!plan.total} onClick={doReplaceAcross} title={describePlan(plan)}>
            In all notes{plan.total ? ` (${plan.total})` : ""}
          </button>
        )}
      </div>
      )}
      <div className="mt-1 flex items-center gap-2 px-1 text-xs text-dim">
        <label className="flex items-center gap-1">
          <input type="checkbox" checked={find.caseSensitive} onChange={() => setFind(toggleCase(find))} /> Match case
        </label>
        <label className="flex items-center gap-1">
          <input type="checkbox" checked={find.wholeWord} onChange={() => setFind(toggleWholeWord(find))} /> Whole word
        </label>
        <span>Literal search, no patterns.</span>
      </div>
    </div>
  );
}
