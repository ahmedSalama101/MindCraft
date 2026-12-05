"use client";
import { useEffect, useMemo, useRef, useState } from "react";
import { Note } from "@/lib/notes";
import { moveSelection, rank } from "@/lib/commands/palette";

export type PaletteAction = { id: string; label: string; hint?: string; run: () => void; shortcut?: string };

type Item = { key: string; label: string; hint?: string; shortcut?: string; run: () => void };

/** How many commands and how many notes the list shows. The ranking decides which ones; these only stop a
 *  broad query from turning the palette into a scrolling document. */
const ACTION_LIMIT = 6;
const NOTE_LIMIT = 8;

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
  const input = useRef<HTMLInputElement>(null);
  const area = useRef<HTMLTextAreaElement>(null);

  useEffect(() => {
    (mode === "capture" ? area : input).current?.focus();
  }, [mode]);

  // The ranking is `lib/commands/palette.ts`, not an inline `includes`: a command whose label starts with
  // what was typed comes before one that merely contains it, and the order is stable for the same query.
  const items = useMemo<Item[]>(() => {
    const acts: Item[] = actions.map((a) => ({ key: "a:" + a.id, label: a.label, hint: a.hint, shortcut: a.shortcut, run: a.run }));
    const noteItems: Item[] = notes.map((n) => ({ key: "n:" + n.id, label: n.title, hint: n.folder || undefined, run: () => onOpenNote(n.id) }));
    return [...rank(acts, q, ACTION_LIMIT), ...(q.trim() ? rank(noteItems, q, NOTE_LIMIT) : [])];
  }, [q, actions, notes, onOpenNote]);

  /** The highlighted row. A stale index (the list shrank after a keystroke) is clamped rather than left
   *  pointing past the end, where Enter would run nothing. */
  const at = items.length ? Math.min(idx, items.length - 1) : 0;

  const runItem = (it?: Item) => { if (!it) return; onClose(); it.run(); };

  const onKey = (e: React.KeyboardEvent) => {
    if (e.key === "Escape") { e.preventDefault(); onClose(); return; }
    if (mode !== "cmd") return;
    if (e.key === "ArrowDown") { e.preventDefault(); setIdx(moveSelection(at, 1, items.length)); }
    else if (e.key === "ArrowUp") { e.preventDefault(); setIdx(moveSelection(at, -1, items.length)); }
    else if (e.key === "Enter") { e.preventDefault(); runItem(items[at]); }
  };

  const saveCapture = () => {
    const t = text.trim();
    if (!t) return;
    onClose();
    onCapture(t);
  };

  return (
    <div className="fixed inset-0 z-50 flex flex-col bg-black/60 p-3 pt-[10vh]" onClick={onClose}>
      <div className="mx-auto w-full max-w-lg overflow-hidden rounded-xl border border-line bg-panel shadow-2xl" onClick={(e) => e.stopPropagation()} onKeyDown={onKey}>
        {mode === "cmd" ? (
          <>
            <input
              ref={input}
              value={q}
              onChange={(e) => { setQ(e.target.value); setIdx(0); }}
              placeholder="Search notes or run a command"
              dir="auto"
              className="w-full border-b border-line bg-transparent px-4 py-4 text-[16px] outline-none"
            />
            <div className="max-h-[55vh] overflow-auto py-1">
              {items.length === 0 && <p className="px-4 py-3 text-sm text-dim">Nothing matches.</p>}
              {items.map((it, i) => (
                <button
                  key={it.key}
                  onMouseEnter={() => setIdx(i)}
                  onClick={() => runItem(it)}
                  className={`flex w-full items-center gap-2 border-s-2 px-4 py-2.5 text-start text-[15px] ${i === at ? "border-s-on-accent-2 bg-accent-2 text-on-accent-2" : "border-s-transparent"}`}
                >
                  <span className="min-w-0 flex-1 truncate" dir="auto">{it.label}</span>
                  {it.shortcut && <kbd className={`shrink-0 rounded border border-line px-1.5 py-0.5 text-xs ${i === at ? "text-on-accent-2" : "text-dim"}`}>{it.shortcut}</kbd>}
                  {it.hint && <span className={`shrink-0 text-xs ${i === at ? "text-on-accent-2" : "text-dim"}`} dir="auto">{it.hint}</span>}
                </button>
              ))}
            </div>
            <div className="flex items-center justify-between border-t border-line px-4 py-2 text-xs text-dim">
              <button onClick={() => setMode("capture")} className="rounded px-1 py-1 active:bg-line">Quick capture…</button>
              <span>↑↓ move · ⏎ open · Esc close</span>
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
              className="w-full resize-none rounded-lg border border-line-strong bg-bg px-3 py-3 text-[15px] outline-none"
            />
            <div className="mt-2 flex gap-2">
              <button onClick={saveCapture} disabled={!text.trim()} className="flex-1 rounded-lg border border-on-accent bg-accent px-4 py-3 font-medium text-black disabled:opacity-40">Save</button>
              <button onClick={() => setMode("cmd")} className="rounded-lg border border-line-strong bg-line px-4 py-3">Back</button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
