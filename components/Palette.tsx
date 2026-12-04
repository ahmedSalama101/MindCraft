"use client";
import { useEffect, useMemo, useRef, useState } from "react";
import { Note, norm } from "@/lib/notes";

export type PaletteAction = { id: string; label: string; hint?: string; run: () => void };

type Item = { key: string; label: string; hint?: string; run: () => void };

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

  const items = useMemo<Item[]>(() => {
    const s = norm(q);
    const acts = actions
      .filter((a) => !s || norm(a.label).includes(s))
      .slice(0, 6)
      .map((a) => ({ key: "a:" + a.id, label: a.label, hint: a.hint, run: a.run }));
    const noteItems = notes
      .filter((n) => (s ? norm(n.title).includes(s) : false))
      .slice(0, 8)
      .map((n) => ({ key: "n:" + n.id, label: n.title, hint: n.folder || undefined, run: () => onOpenNote(n.id) }));
    return [...acts, ...noteItems];
  }, [q, actions, notes, onOpenNote]);

  useEffect(() => setIdx(0), [q]);

  const runItem = (it?: Item) => { if (!it) return; onClose(); it.run(); };

  const onKey = (e: React.KeyboardEvent) => {
    if (e.key === "Escape") { e.preventDefault(); onClose(); return; }
    if (mode !== "cmd") return;
    if (e.key === "ArrowDown") { e.preventDefault(); setIdx((i) => Math.min(i + 1, items.length - 1)); }
    else if (e.key === "ArrowUp") { e.preventDefault(); setIdx((i) => Math.max(i - 1, 0)); }
    else if (e.key === "Enter") { e.preventDefault(); runItem(items[idx]); }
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
              onChange={(e) => setQ(e.target.value)}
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
                  className={`flex w-full items-center gap-2 px-4 py-2.5 text-start text-[15px] ${i === idx ? "bg-line text-accent" : ""}`}
                >
                  <span className="min-w-0 flex-1 truncate" dir="auto">{it.label}</span>
                  {it.hint && <span className="shrink-0 text-xs text-dim" dir="auto">{it.hint}</span>}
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
