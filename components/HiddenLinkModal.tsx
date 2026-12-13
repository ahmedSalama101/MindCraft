"use client";
/** Why two notes are linked when neither one names the other.
 *
 *  A hidden link is a suggestion, so the modal shows evidence rather than a claim: the passage from each note
 *  that carried the score, and the words the two texts share when they share any. Everything it shows comes
 *  from the notes on this device - the vectors, the text - and nothing is sent anywhere to explain a link.
 *
 *  It closes the way every other thing in this app closes: Escape, the button, or the backdrop.
 */
import { useEffect, useRef } from "react";
import { evidenceFor, type HiddenPair } from "@/lib/hidden-links";
import type { Note } from "@/lib/notes";

export default function HiddenLinkModal({ pair, notes, onClose, onOpen }: {
  pair: HiddenPair;
  notes: Note[];
  onClose: () => void;
  onOpen: (id: string) => void;
}) {
  const a = notes.find((n) => n.id === pair.a);
  const b = notes.find((n) => n.id === pair.b);
  const evidence = evidenceFor(pair, notes);
  const ref = useRef<HTMLDivElement>(null);

  // Escape closes it, and focus moves into the dialog so a keyboard has somewhere to be.
  useEffect(() => {
    ref.current?.focus();
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") { e.stopPropagation(); onClose(); } };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  const side = (note: Note | undefined, text: string) => (
    <div className="min-w-0 flex-1 rounded-xl bg-line/40 p-3">
      <div className="mb-1 truncate text-sm font-semibold text-ink" dir="auto">{note?.title ?? "A note"}</div>
      <p className="max-h-40 overflow-auto text-sm text-dim" dir="auto">{text || "No passage to show."}</p>
      {note && (
        <button onClick={() => onOpen(note.id)} className="mt-2 rounded-lg bg-line px-3 py-1.5 text-xs text-accent">Open this note</button>
      )}
    </div>
  );

  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center bg-black/40 p-3 sm:items-center" onClick={onClose}>
      <div
        ref={ref}
        role="dialog"
        aria-modal="true"
        aria-label="Why these two notes are linked"
        tabIndex={-1}
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-2xl rounded-2xl border border-line bg-panel p-4 shadow-[var(--shadow-island)] outline-none"
      >
        <div className="mb-2 flex items-start justify-between gap-3">
          <div className="min-w-0">
            <h2 className="text-base font-bold text-ink">Why these two are linked</h2>
            <p className="mt-0.5 text-xs text-dim">
              Neither note links the other in its text. These are the passages whose meaning came closest, found on this device from the note text already indexed.
            </p>
          </div>
          <button onClick={onClose} aria-label="Close" className="shrink-0 rounded-md px-2 py-1 text-sm text-dim hover:text-ink">✕</button>
        </div>
        <div className="flex flex-col gap-2 sm:flex-row">
          {side(a, evidence.aText)}
          {side(b, evidence.bText)}
        </div>
        {evidence.shared.length > 0 && (
          <p className="mt-2 text-xs text-dim" dir="auto">Words they share: {evidence.shared.slice(0, 8).join(", ")}</p>
        )}
      </div>
    </div>
  );
}
