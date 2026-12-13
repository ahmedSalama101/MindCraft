"use client";
import { useCallback, useEffect, useId, useMemo, useRef, useState } from "react";
import { Note } from "@/lib/notes";
import { keyIntent, moveSelection, pageSelection, rankWithMatches, segments, type Match, type Range } from "@/lib/commands/palette";
import { MOTION, useSurface } from "./motion";
import { VirtualList } from "./VirtualList";

export type PaletteAction = {
  id: string;
  label: string;
  hint?: string;
  /** What the row does. A row that opens a page (`sub`) has nothing to run: choosing it opens that page,
   *  and choosing one of the options in it is what runs. */
  run?: () => void;
  shortcut?: string;
  /** A command whose own list opens inside the palette instead of the palette closing. Escape then goes
   *  back to the list it came from rather than closing the whole thing. */
  sub?: PaletteAction[];
};

type Row = {
  key: string;
  label: string;
  hint?: string;
  shortcut?: string;
  run?: () => void;
  sub?: PaletteAction[];
  /** The characters of the label, and of the hint, that matched - in the coordinates of the text drawn. */
  labelRanges: Range[];
  hintRanges: Range[];
};

/** One page of the palette's stack: a list that was opened from a row, with the query that was on screen
 *  when it was opened, so going back returns to the list the person was looking at. */
type Page = { title: string; items: PaletteAction[]; query: string };

/** How many commands the list shows before it stops. The ranking decides which ones. Notes are not capped:
 *  the list draws a window over them, so every note that matches is reachable, which is the same rule the
 *  sidebar and the results pane follow. */
const ACTION_LIMIT = 6;

/** The rows a group holds, and the empty line it shows when it holds none. Every group has its own, because
 *  "no commands match" and "no notes match" are different facts and one line for both hides the notes. */
type Section = { id: string; title: string; empty: string; rows: Row[]; from: number };

const rowOf = (action: PaletteAction, match: Match | null): Row => ({
  key: "a:" + action.id,
  label: action.label,
  hint: action.hint,
  shortcut: action.shortcut,
  run: action.run,
  sub: action.sub,
  labelRanges: match?.where === "label" ? match.ranges : [],
  hintRanges: match?.where === "hint" ? match.ranges : [],
});

/** Draws a row's text with the characters that matched marked.
 *
 *  The mark is a background rather than a colour: the row's text colour is already carrying the state (the
 *  active row is drawn in the accent), and a second colour on top of that is a contrast question with no
 *  answer that holds in both themes. */
function Marked({ text, ranges }: { text: string; ranges: Range[] }) {
  const parts = segments(text, ranges);
  if (parts.length === 1 && !parts[0].hit) return <>{text}</>;
  return (
    <>
      {parts.map((part, i) =>
        part.hit ? (
          <span key={i} className="rounded-[3px] bg-accent/25">{part.text}</span>
        ) : (
          <span key={i}>{part.text}</span>
        ),
      )}
    </>
  );
}

export default function Palette({
  notes, actions, onOpenNote, onCapture, onClose,
}: {
  notes: Note[];
  actions: PaletteAction[];
  onOpenNote: (id: string) => void;
  onCapture: (text: string) => void;
  onClose: () => void;
}) {
  const [q, setQ] = useState("");
  const [idx, setIdx] = useState(0);
  const [mode, setMode] = useState<"cmd" | "capture">("cmd");
  const [text, setText] = useState("");
  /** The pages opened from rows, outermost first. Empty is the list the palette opens on. */
  const [stack, setStack] = useState<Page[]>([]);
  const page = stack.length ? stack[stack.length - 1] : null;
  const input = useRef<HTMLInputElement>(null);
  const area = useRef<HTMLTextAreaElement>(null);
  /** Opening and leaving. Escape, a click on the scrim and running a row all leave by the same door, so
   *  the one close that waits for the fade is the only way out of the palette. */
  const { state, closing, close } = useSurface(onClose, MOTION.overlay);
  /** The input method's claim on the keyboard. A ref, not state: it changes between two keystrokes and
   *  nothing on screen depends on it, so a render per composition event would be wasted work. */
  const composing = useRef(false);
  const base = useId();
  const inputId = `${base}-input`;
  const listId = `${base}-list`;

  useEffect(() => {
    (mode === "capture" ? area : input).current?.focus();
  }, [mode, stack.length]);

  // The ranking is `lib/commands/palette.ts`, not an inline `includes`: a command whose label starts with
  // what was typed comes before one that merely contains it, and the order is stable for the same query.
  // The same pass reports which characters matched, which is what the row marks.
  const commandRows = useMemo<Row[]>(() => {
    const source = page ? page.items : actions;
    const entries = source.map((a) => ({ label: a.label, hint: a.hint, action: a }));
    return rankWithMatches(entries, q, page ? 50 : ACTION_LIMIT).map(({ item, match }) => rowOf(item.action, match));
  }, [page, actions, q]);

  // Notes are searched from the top level only. Inside a page the person is choosing between that page's
  // options, and a note in the middle of them would be the palette answering a question it was not asked.
  const noteRows = useMemo<Row[]>(() => {
    if (page || !q.trim()) return [];
    const entries = notes.map((n) => ({ label: n.title, hint: n.folder || undefined, note: n }));
    return rankWithMatches(entries, q, entries.length).map(({ item, match }) => ({
      key: "n:" + item.note.id,
      label: item.note.title,
      hint: item.note.folder || undefined,
      run: () => onOpenNote(item.note.id),
      labelRanges: match.where === "label" ? match.ranges : [],
      hintRanges: match.where === "hint" ? match.ranges : [],
    }));
  }, [page, q, notes, onOpenNote]);

  const sections = useMemo<Section[]>(() => {
    const groups = page
      ? [{ id: "options", title: "", empty: "No option matches.", rows: commandRows }]
      : [
          { id: "commands", title: "Commands", empty: "No command matches.", rows: commandRows },
          { id: "notes", title: "Notes", empty: q.trim() ? "No note matches." : "Type to search your notes.", rows: noteRows },
        ];
    let from = 0;
    return groups.map((g) => {
      const section = { ...g, from };
      from += g.rows.length;
      return section;
    });
  }, [page, commandRows, noteRows, q]);

  /** Every row in the order it is drawn, so one index addresses the whole list and the arrow keys walk
   *  from the last command into the first note without the component knowing which group it is in. */
  const rows = useMemo(() => sections.flatMap((s) => s.rows), [sections]);

  /** The highlighted row. A stale index (the list shrank after a keystroke) is clamped rather than left
   *  pointing past the end, where Enter would run nothing. */
  const at = rows.length ? Math.min(idx, rows.length - 1) : 0;

  /** The list as one flat run of entries: a group's title, its rows, or its "nothing matches" line. The
   *  window draws a slice of these, and the highlighted row is one of them, which is how Enter still runs
   *  the row a person can see when the notes below the commands run to hundreds. */
  type Entry =
    | { kind: "head"; key: string; id: string; title: string }
    | { kind: "empty"; key: string; text: string }
    | { kind: "row"; key: string; gi: number; row: Row };

  const entries = useMemo<Entry[]>(() => {
    const out: Entry[] = [];
    for (const section of sections) {
      if (section.title) out.push({ kind: "head", key: "h:" + section.id, id: `${base}-head-${section.id}`, title: section.title });
      if (section.rows.length === 0) out.push({ kind: "empty", key: "e:" + section.id, text: section.empty });
      else section.rows.forEach((row, i) => out.push({ kind: "row", key: row.key, gi: section.from + i, row }));
    }
    return out;
  }, [sections, base]);

  /** The runs of entries that belong to one group, so the window can keep a group's heading and its rows
   *  together in the structure even when only part of the group is on screen. */
  const entryGroups = useMemo(() => {
    const out: { start: number; end: number; id: string; labelId?: string }[] = [];
    let at = 0;
    for (const section of sections) {
      const from = at;
      if (section.title) at += 1;
      at += section.rows.length || 1;
      if (section.title) out.push({ start: from, end: at, id: section.id, labelId: `${base}-head-${section.id}` });
    }
    return out;
  }, [sections, base]);

  /** Where the highlighted row is in the entries, so the window can keep it on screen. */
  const atEntry = useMemo(() => entries.findIndex((e) => e.kind === "row" && e.gi === at), [entries, at]);

  const paletteRow = (i: number) => {
    const entry = entries[i];
    if (!entry) return null;
    if (entry.kind === "head") return <div id={entry.id} className="px-4 pb-1 pt-2 text-xs text-dim">{entry.title}</div>;
    if (entry.kind === "empty") return <p className="px-4 py-2 text-sm text-dim" dir="auto">{entry.text}</p>;
    const { row, gi } = entry;
    return (
      <div
        key={row.key}
        className={`flex w-full cursor-pointer items-center gap-2 px-4 py-2.5 text-start text-[15px] ${gi === at ? "bg-line text-accent" : ""}`}
      >
        <span className="min-w-0 flex-1 truncate" dir="auto"><Marked text={row.label} ranges={row.labelRanges} /></span>
        {row.shortcut && <kbd className="shrink-0 rounded border border-line px-1.5 py-0.5 text-xs text-dim">{row.shortcut}</kbd>}
        {row.hint && <span className="shrink-0 text-xs text-dim" dir="auto"><Marked text={row.hint} ranges={row.hintRanges} /></span>}
        {row.sub && <span aria-hidden="true" className="shrink-0 text-xs text-dim">›</span>}
      </div>
    );
  };

  const runRow = (row?: Row) => {
    if (!row) return;
    if (row.sub) {
      setStack((s) => [...s, { title: row.label, items: row.sub ?? [], query: q }]);
      setQ("");
      setIdx(0);
      return;
    }
    // Choosing a row closes at once, not after the fade: the row's own work starts on this frame and the
    // palette must not still be on screen, or the next shortcut would be toggling a surface that is
    // already on its way out. The exit is for the dismissals that do nothing else - Escape and the scrim.
    onClose();
    row.run?.();
  };

  /** One level back: out of a page to the list it came from, and out of the palette from the top. */
  const back = useCallback(() => {
    if (!stack.length) { close(); return; }
    const leaving = stack[stack.length - 1];
    setStack((s) => s.slice(0, -1));
    setQ(leaving.query);
    setIdx(0);
  }, [stack, close]);

  /** How many rows a Page Up or Page Down covers: as many as the list shows at this size, measured rather
   *  than assumed, because the same palette is a phone sheet and a desktop dialog. It reads the box the
   *  window draws into, which is the element with the listbox role. */
  const pageRows = () => {
    const el = typeof document === "undefined" ? null : document.getElementById(listId);
    const row = el?.querySelector<HTMLElement>('[role="option"]');
    const height = row?.offsetHeight ?? 0;
    return height > 0 && el ? Math.max(1, Math.floor(el.clientHeight / height)) : 5;
  };

  const onKey = (e: React.KeyboardEvent) => {
    // Escape from the capture surface closes the palette, which is what it has always done: the note it
    // would otherwise go back to is the one it was opened from, and there is nothing typed there to keep.
    if (mode === "capture") {
      if (e.key === "Escape") { e.preventDefault(); close(); }
      else if (e.key === "Tab") e.preventDefault();
      return;
    }
    // Backspace on an empty query leaves a page, the way every list-within-a-list does.
    if (e.key === "Backspace" && q === "" && stack.length) { e.preventDefault(); back(); return; }
    const intent = keyIntent(e.key, {
      composing: composing.current || e.nativeEvent.isComposing || e.nativeEvent.keyCode === 229,
      depth: stack.length,
      modified: e.metaKey || e.ctrlKey || e.altKey,
    });
    if (intent.kind === "none") return;
    e.preventDefault();
    switch (intent.kind) {
      case "trap": return;
      case "close": close(); return;
      case "back": back(); return;
      case "move": setIdx(moveSelection(at, intent.delta, rows.length)); return;
      case "page": setIdx(pageSelection(at, intent.delta, rows.length, pageRows())); return;
      case "edge": setIdx(intent.to === "first" ? 0 : Math.max(rows.length - 1, 0)); return;
      case "run": runRow(rows[at]); return;
    }
  };

  const saveCapture = () => {
    const t = text.trim();
    if (!t) return;
    onClose();
    onCapture(t);
  };

  return (
    <div
      className={`motion-scrim fixed inset-0 z-50 flex flex-col bg-black/60 p-3 pt-[10vh]${closing ? " motion-leaving" : ""}`}
      data-state={state}
      onClick={close}
      role="presentation"
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label="Command palette"
        data-state={state}
        className="motion-dialog mx-auto w-full max-w-lg overflow-hidden rounded-xl border border-line bg-panel shadow-2xl"
        onClick={(e) => e.stopPropagation()}
        onKeyDown={onKey}
      >
        {mode === "cmd" ? (
          <>
            {page && (
              <div className="flex items-center gap-2 border-b border-line px-3 py-2">
                <button type="button" onClick={back} aria-label="Back to the list" className="rounded px-1.5 py-0.5 text-sm text-dim active:bg-line">←</button>
                <span className="min-w-0 truncate text-xs text-dim" dir="auto">{page.title}</span>
              </div>
            )}
            {/* A placeholder is not a label: it disappears on the first keystroke and it is not what a
                screen reader announces the field as. The visible instruction stays the placeholder so the
                field reads the same as it always has, and this is the name it actually carries. */}
            <label htmlFor={inputId} className="sr-only">Search notes or run a command</label>
            <input
              id={inputId}
              ref={input}
              value={q}
              onChange={(e) => { setQ(e.target.value); setIdx(0); }}
              onCompositionStart={() => { composing.current = true; }}
              onCompositionEnd={() => { composing.current = false; }}
              placeholder="Search notes or run a command"
              dir="auto"
              role="combobox"
              aria-expanded
              aria-controls={listId}
              aria-autocomplete="list"
              aria-activedescendant={rows[at] ? `${base}-opt-${at}` : undefined}
              className="w-full border-b border-line bg-transparent px-4 py-4 text-[16px] outline-none"
            />
            <VirtualList
              id={listId}
              role="listbox"
              label={page ? page.title : "Commands and notes"}
              className="py-1"
              style={{ maxHeight: "55vh" }}
              count={entries.length}
              groups={entryGroups}
              rowRole="option"
              rowAttributes={(i) => {
                const entry = entries[i];
                if (entry?.kind !== "row") return {};
                // The row element is the option: it carries the id the field points at, whether it is the
                // highlighted one, and what choosing it does. A click anywhere in the row reaches it because
                // the handler is on the element a person is actually aiming at.
                return {
                  id: `${base}-opt-${entry.gi}`,
                  "aria-selected": entry.gi === at,
                  tabIndex: -1,
                  onClick: () => runRow(entry.row),
                  onMouseEnter: () => setIdx(entry.gi),
                };
              }}
              estimate={(i) => (entries[i]?.kind === "row" ? 44 : entries[i]?.kind === "head" ? 28 : 36)}
              activeIndex={atEntry >= 0 ? atEntry : undefined}
              pageStep={pageRows()}
              renderRow={paletteRow}
            />
            <div className="flex items-center justify-between border-t border-line px-4 py-2 text-xs text-dim">
              <button type="button" onClick={() => setMode("capture")} className="rounded px-1 py-1 active:bg-line">Quick capture…</button>
              <span>{page ? "↑↓ move · ⏎ open · Esc back" : "↑↓ move · ⏎ open · Esc close"}</span>
            </div>
          </>
        ) : (
          <div className="p-3">
            <p className="px-1 pb-2 text-xs text-dim">Quick capture goes to today&apos;s daily note.</p>
            <textarea
              ref={area}
              value={text}
              onChange={(e) => setText(e.target.value)}
              rows={4}
              dir="auto"
              placeholder="Write it down…"
              className="w-full resize-none rounded-lg bg-bg px-3 py-3 text-[15px] outline-none"
            />
            <div className="mt-2 flex gap-2">
              <button onClick={saveCapture} disabled={!text.trim()} className="flex-1 rounded-lg bg-accent px-4 py-3 font-medium text-black disabled:opacity-40">Save</button>
              <button onClick={() => setMode("cmd")} className="rounded-lg bg-line px-4 py-3">Back</button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
