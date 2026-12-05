"use client";
import { Note, snippet } from "@/lib/notes";

type Props = {
  notes: Note[];
  onRestore: (id: string) => void;
  onPurge: (id: string) => void;
  onEmpty: () => void;
  onClose: () => void;
};

/** The trash is a real screen, not a dialog: a person who deleted the wrong note needs to see what is
 *  in there, read enough of it to recognise it, and put it back. Deleting for good lives here only,
 *  behind its own confirmation. */
export default function Trash({ notes, onRestore, onPurge, onEmpty, onClose }: Props) {
  return (
    <div className="flex h-full flex-col bg-bg">
      <header className="safe-t flex items-center gap-2 border-b border-line px-2 py-2">
        <button onClick={onClose} aria-label="Back" className="shrink-0 rounded-md px-2 py-2 text-lg active:bg-line">←</button>
        <h2 className="flex-1 text-lg font-semibold">Trash</h2>
        {notes.length > 0 && (
          <button onClick={onEmpty} className="shrink-0 rounded-md bg-red-950 px-3 py-2 text-sm text-red-300 active:bg-red-900">Empty trash</button>
        )}
      </header>
      <div className="flex-1 overflow-auto px-2 pb-6">
        {notes.length === 0 && <p className="p-4 text-sm text-dim">The trash is empty. Deleted notes stay here until you empty it.</p>}
        {notes.map((n) => (
          <div key={n.id} className="rounded-lg px-3 py-3 active:bg-line">
            <div className="text-[15px]" dir="auto">{n.title}</div>
            <div className="truncate text-xs text-dim" dir="auto">
              {n.folder ? `${n.folder} · ` : ""}
              {n.deletedAt ? `deleted ${new Date(n.deletedAt).toLocaleString()}` : "deleted"}
              {n.content ? ` · ${snippet(n.content, "", 60)}` : ""}
            </div>
            <div className="mt-2 flex gap-2">
              <button onClick={() => onRestore(n.id)} className="rounded-md bg-accent px-3 py-1.5 text-sm font-medium text-black">Restore</button>
              <button onClick={() => onPurge(n.id)} className="rounded-md bg-panel px-3 py-1.5 text-sm text-red-300 active:bg-line">Delete forever</button>
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}
