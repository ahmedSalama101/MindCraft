"use client";
import { useMemo, useState } from "react";
import type { Note } from "@/lib/notes";
import {
  caretFor, currentOf, initialFind, matchesOf, openFind, optionsOf, regexScanOf, step, summary, toggleCase,
  toggleRegex, toggleWholeWord, withQuery, withReplacement,
} from "@/lib/editor/find-state";
import { describePlan, planAcrossNotes, replaceAll } from "@/lib/editor/replace";
import { regexMatches, replaceWithRegex } from "@/lib/editor/regex";
import { replaceAllInNote, replaceInNote } from "@/lib/commands/note-commands";
import type { CommandCall } from "@/lib/commands/types";
import type { Confirm } from "./ConfirmDialog";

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
  /** The app's own confirmation. Absent means the cross-note replace is not offered, never offered-and-
   *  silently-refused: a native window.confirm is answered "no" by any client that suppresses dialogs. */
  onConfirm?: Confirm;
  onClose: () => void;
};

/** Find and replace over one note, with the cross-note replace behind a confirmation that names the notes
 *  and the counts.
 *
 *  The bar holds no state that matters: `find-state.ts` owns what is current and what "3 of 12" says, and
 *  `replace.ts` owns the splice, so the only things here are the fields and the buttons. Everything it
 *  writes goes out through `onApply`, which means a replace is undoable exactly like a keystroke.
 */
export default function FindBar({ note, notes = [], onSelect, onReplaceAcross, onRun, onConfirm, onClose }: Props) {
  const [find, setFind] = useState(() => openFind(initialFind));

  const current = currentOf(find, note.content);
  // Regex mode: one scan answers both "how many" and "is the pattern valid". The bar shows the reason under
  // the field and disables the replace buttons while the pattern is invalid, so a broken pattern can never
  // reach a command.
  const scan = regexScanOf(find, note.content);
  const regexError = scan && !scan.ok ? scan.error : null;
  const truncated = scan && scan.ok ? scan.truncated : null;
  const count = regexError ? 0 : matchesOf(find, note.content).length;
  const plan = useMemo(() => {
    const others = notes.filter((n) => n.id !== note.id);
    if (!onReplaceAcross || !find.query) return { total: 0, notes: [] as { id: string; title: string; count: number }[] };
    if (!find.regex) return planAcrossNotes(others, find.query, optionsOf(find));
    const changed: { id: string; title: string; count: number }[] = [];
    let total = 0;
    for (const n of others) {
      const s = regexMatches(n.content, find.query, optionsOf(find));
      if (!s.ok || !s.matches.length) continue;
      changed.push({ id: n.id, title: n.title, count: s.matches.length });
      total += s.matches.length;
    }
    return { total, notes: changed };
  }, [onReplaceAcross, notes, note.id, find]);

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
      offset: current.start, caseSensitive: find.caseSensitive, wholeWord: find.wholeWord, regex: find.regex,
    }));
    setFind((s) => ({ ...s, current: Math.min(s.current, Math.max(count - 1, 0)) }));
  };

  const doReplaceAll = () => {
    if (!onRun) return;
    onRun(replaceAllInNote({
      noteId: note.id, query: find.query, replacement: find.replacement,
      caseSensitive: find.caseSensitive, wholeWord: find.wholeWord, regex: find.regex,
    }));
  };

  const doReplaceAcross = async () => {
    if (!onReplaceAcross || !onConfirm || !plan.total) return;
    const yes = await onConfirm({
      title: "Replace in other notes?",
      message: describePlan(plan),
      confirmLabel: "Replace",
    });
    if (!yes) return;
    const changes: { noteId: string; content: string }[] = [];
    for (const change of plan.notes) {
      const source = notes.find((n) => n.id === change.id);
      if (!source) continue;
      if (find.regex) {
        const rx = replaceWithRegex(source.content, find.query, find.replacement, optionsOf(find));
        if (rx.ok) changes.push({ noteId: change.id, content: rx.text });
        continue;
      }
      changes.push({ noteId: change.id, content: replaceAll(source.content, find.query, find.replacement, optionsOf(find)).text });
    }
    if (changes.length) onReplaceAcross(changes);
  };

  const field = "min-w-0 flex-1 rounded-md bg-bg px-2 py-1.5 text-sm outline-none";
  const button = "shrink-0 rounded-md bg-panel px-2 py-1.5 text-sm active:bg-line disabled:opacity-40";

  return (
    <div className="motion-in border-b border-line bg-panel px-2 py-2" role="search" aria-label="Find and replace">
      <div className="flex items-center gap-1">
        <input
          autoFocus value={find.query} dir="auto" aria-label="Find" placeholder="Find in this note"
          onChange={(e) => setFind(withQuery(find, e.target.value))}
          onKeyDown={(e) => {
            if (e.key === "Enter") { e.preventDefault(); go(e.shiftKey ? -1 : 1); }
            if (e.key === "Escape") { e.preventDefault(); onClose(); }
          }}
          aria-invalid={regexError ? true : undefined}
          aria-describedby={regexError ? "find-error" : undefined}
          className={`${field} ${regexError ? "ring-1 ring-[rgb(var(--danger))]" : ""}`}
        />
        <span className="shrink-0 px-1 text-xs text-dim" aria-live="polite">
          {regexError ? "Invalid pattern" : summary(find, note.content)}{truncated === "limit" ? " · stopped at 10,000" : ""}
        </span>
        <button className={button} aria-label="Previous match" disabled={!count} onClick={() => go(-1)}>↑</button>
        <button className={button} aria-label="Next match" disabled={!count} onClick={() => go(1)}>↓</button>
        <button className={button} aria-label="Close find" onClick={onClose}>✕</button>
      </div>
      {onRun && (
      <div className="mt-1 flex items-center gap-1">
        <input
          value={find.replacement} dir="auto" aria-label="Replace with" placeholder="Replace with"
          onChange={(e) => setFind(withReplacement(find, e.target.value))}
          onKeyDown={(e) => { if (e.key === "Escape") { e.preventDefault(); onClose(); } }}
          className={field}
        />
        <button className={button} disabled={!current || !!regexError} onClick={doReplace}>Replace</button>
        <button className={button} disabled={!count || !!regexError} onClick={doReplaceAll}>Replace all</button>
        {onReplaceAcross && (
          <button className={button} disabled={!plan.total || !!regexError} onClick={doReplaceAcross} title={describePlan(plan)}>
            In all notes{plan.total ? ` (${plan.total})` : ""}
          </button>
        )}
      </div>
      )}
      {/* On a phone the three switches and the pattern-mode note do not fit on one line: without the wrap the
          row runs past the bar and takes the replace buttons with it. The note gets its own line below them,
          where it is readable instead of squeezed into a column. */}
      <div className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-1 px-1 text-xs text-dim">
        <label className="flex items-center gap-1 whitespace-nowrap">
          <input type="checkbox" checked={find.caseSensitive} onChange={() => setFind(toggleCase(find))} /> Match case
        </label>
        <label className={`flex items-center gap-1 whitespace-nowrap ${find.regex ? "opacity-50" : ""}`}>
          <input type="checkbox" checked={find.wholeWord} disabled={find.regex} onChange={() => setFind(toggleWholeWord(find))} /> Whole word
        </label>
        <label className="flex items-center gap-1 whitespace-nowrap">
          <input type="checkbox" checked={find.regex} onChange={() => setFind(toggleRegex(find))} /> Regex
        </label>
        <span className="w-full sm:w-auto">{find.regex ? "Pattern mode: $1 and $& expand, $$ is a dollar. A slow pattern can still freeze the tab." : "Literal search, no patterns."}</span>
      </div>
      {regexError && (
        <p id="find-error" role="alert" className="mt-1 px-1 text-xs text-[rgb(var(--danger))]">{regexError}</p>
      )}
    </div>
  );
}
