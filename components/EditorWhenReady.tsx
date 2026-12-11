"use client";
import { useEffect, useState, type ComponentProps } from "react";
import Editor from "./Editor";
import NotePreview from "./NotePreview";

/** The note first, the editor a frame later.
 *
 *  Opening a note used to be one blocked second: mounting CodeMirror measured as a single task of 600 to 900ms
 *  on a phone-sized viewport with the CPU throttled six times, and it cost the same at twenty notes as at four
 *  hundred - the editor, not the notebook. So the note's text is painted by the renderer at once, and the
 *  editable surface is mounted after that paint. A tap that answers immediately and an editor that arrives just
 *  after beats a second of nothing.
 *
 *  The switch is two animation frames, not a guessed delay: the first frame is this render reaching the screen,
 *  the second is the editor mounting after it. */
export default function EditorWhenReady({ note, ...rest }: ComponentProps<typeof Editor>) {
  const [ready, setReady] = useState(false);
  // Mounted per note (App keys it by the note's id), so the initial state is the whole reset.
  useEffect(() => {
    let second = 0;
    const first = requestAnimationFrame(() => { second = requestAnimationFrame(() => setReady(true)); });
    return () => { cancelAnimationFrame(first); cancelAnimationFrame(second); };
  }, []);
  if (!ready) return <NotePreview note={note} notes={rest.notes} />;
  return <Editor note={note} {...rest} />;
}
