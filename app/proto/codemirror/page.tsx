"use client";
/** The CodeMirror 6 prototype, at /proto/codemirror. Nothing in the app links here and nothing else changed:
 *  the route is the flag. It opens the notebook the app already has on this device, shows one note in
 *  CodeMirror, and writes the body back through the same call the app's autosave uses.
 *
 *  `?note=<id>` opens a named note, so a check can walk every note in turn.
 */
import { useCallback, useEffect, useRef, useState } from "react";
import CodeMirrorNote from "@/components/proto/CodeMirrorNote";
import { type ProtoNotebook, openNotebook, saveNoteBody } from "@/lib/proto/notebook";
import "./proto.css";

type Status = { state: "idle" | "saving" | "saved" | "error"; message?: string };

const IDLE = "Changes are written 400ms after you stop typing.";

export default function ProtoPage() {
  const notebook = useRef<ProtoNotebook | null>(null);
  const body = useRef("");
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [notes, setNotes] = useState<ProtoNotebook["notes"]>([]);
  const [noteId, setNoteId] = useState("");
  const [status, setStatus] = useState<Status>({ state: "idle" });
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let alive = true;
    void (async () => {
      const opened = await openNotebook();
      if (!alive) return;
      if (opened.status !== "ready") {
        setError(opened.error);
        return;
      }
      notebook.current = opened.notebook;
      setNotes(opened.notebook.notes);
      const wanted = new URLSearchParams(window.location.search).get("note");
      const first = opened.notebook.notes.find((note) => note.id === wanted) ?? opened.notebook.notes[0];
      if (!first) {
        setError("This device has no notes yet, so there is nothing to open.");
        return;
      }
      body.current = first.content;
      setNoteId(first.id);
    })();
    return () => {
      alive = false;
    };
  }, []);

  const write = useCallback(async (id: string) => {
    if (timer.current) {
      clearTimeout(timer.current);
      timer.current = null;
    }
    const book = notebook.current;
    if (!book || !id) return;
    setStatus({ state: "saving" });
    const result = await saveNoteBody(book, id, body.current);
    if (result.status === "error") {
      setStatus({ state: "error", message: result.error });
      return;
    }
    setNotes(book.notes);
    setStatus({ state: "saved", message: result.conflicts ? `${result.conflicts} edit(s) from another tab were kept as separate notes.` : undefined });
  }, []);

  const onChange = useCallback(
    (text: string) => {
      body.current = text;
      setStatus({ state: "idle" });
      if (timer.current) clearTimeout(timer.current);
      timer.current = setTimeout(() => void write(noteId), 400);
    },
    [noteId, write],
  );

  const open = useCallback(
    async (id: string) => {
      if (id === noteId) return;
      await write(noteId);
      const next = notebook.current?.notes.find((note) => note.id === id);
      if (!next) return;
      body.current = next.content;
      setNoteId(id);
    },
    [noteId, write],
  );

  const note = notes.find((candidate) => candidate.id === noteId);
  const line = status.state === "saving" ? "Saving…" : status.state === "saved" ? "Saved" : status.state === "error" ? (status.message ?? "Not saved") : IDLE;

  return (
    <main className="proto-shell">
      <header className="proto-head">
        <p className="proto-kicker">Prototype · CodeMirror 6</p>
        <h1 className="proto-title" dir="auto">{note?.title ?? "Opening the notebook…"}</h1>
      </header>
      {error ? <p className="proto-status proto-error" role="alert">{error}</p> : null}
      {status.message && status.state === "saved" ? <p className="proto-status" role="status">{status.message}</p> : null}
      <div className="proto-bar">
        <button type="button" className="proto-save" onClick={() => void write(noteId)} disabled={!noteId}>Save now</button>
        <p className="proto-status" role="status">{line}</p>
      </div>
      {notes.length > 1 ? (
        <nav className="proto-notes" aria-label="Notes in this notebook">
          {notes.map((candidate) => (
            <button key={candidate.id} type="button" aria-current={candidate.id === noteId} onClick={() => void open(candidate.id)} dir="auto">
              {candidate.title}
            </button>
          ))}
        </nav>
      ) : null}
      {noteId ? <CodeMirrorNote key={noteId} initial={note?.content ?? ""} onChange={onChange} /> : null}
    </main>
  );
}
