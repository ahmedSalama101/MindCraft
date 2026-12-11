"use client";
import { useMemo } from "react";
import type { Note } from "@/lib/notes";
import { renderMarkdown } from "@/lib/markdown";

/** The note's own text, drawn by the same renderer the read view uses, while the editor is on its way.
 *
 *  It exists for a frame or two: opening a note mounts CodeMirror, which measured as a single blocking task of
 *  600 to 900ms on a phone-sized viewport with the CPU throttled six times - and the same at twenty notes as at
 *  four hundred, so it is the editor and not the notebook. This paints what the note says first, so the tap
 *  answers at once and the editable surface arrives right after it. It writes nothing and holds no state. */
export default function NotePreview({ note, notes }: { note: Note; notes: Note[] }) {
  const html = useMemo(() => renderMarkdown(note.content, notes), [note.content, notes]);
  return (
    <div
      className="prose-md read-blocks min-h-0 flex-1 overflow-auto p-4 pb-[var(--island-clearance)] md:mx-auto md:w-full md:max-w-[var(--measure)] md:px-0"
      dir="auto"
      data-testid="note-preview"
      dangerouslySetInnerHTML={{ __html: html }}
    />
  );
}
