"use client";
import { useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from "react";
import { SLASH_ITEMS, applySlash, slashAt, slashItems } from "@/lib/slash";
import { Note, backlinks, editableTitle, norm, safeFileName, textDirection, titleInBody, titleInHeader, withoutTitleHeading } from "@/lib/notes";
import { outboundLinks, unlinkedMentions } from "@/lib/link-panels";
import { headingsIn } from "@/lib/headings";
import { linkSuggestions, type LinkSuggestion } from "@/lib/link-suggest";
import { renderChunks, renderMarkdown } from "@/lib/markdown";
import { useProgressiveChunks } from "@/lib/progressive";
import { AIConfig } from "@/lib/ai";
import AssistSheet from "./AssistSheet";
import { assistRefusal, seenOf, withAssistText, type AssistSeen } from "@/lib/assist";
import { recordRevision } from "@/lib/revisions";
import { formatDay } from "@/lib/dates";
import { downloadNote } from "@/lib/export-note";
import FindBar from "./FindBar";
import { AIMark, AttachIcon, BackIcon, LinkIcon, MoreIcon, OutlineIcon } from "./icons";
import { BINDINGS, type Binding, resolve } from "@/lib/commands/keymap";
import type { CommandCall } from "@/lib/commands/types";

type Props = {
  /** The shortcut table in force, with the person's own choices applied. Defaults when not given. */
  bindings?: Binding[];
  note: Note; notes: Note[]; folders: string[];
  /** Recorded versions of this note, newest last. */
  history: { at: number; title: string }[];
  onRestoreVersion: (at: number) => void;
  onChange: (patch: Partial<Note>) => void;
  /** Applies an edit only if the stored note is still the revision the caller saw. */
  onApplyEdit: (id: string, seen: AssistSeen, change: (note: Note) => Note) => Promise<{ ok: boolean; reason?: string }>;
  onRename: (title: string) => void;
  onOpenTitle: (title: string) => void;
  onOpen: (id: string) => void;
  onDelete: () => void;
  onBack: () => void;
  cfg: AIConfig;
  onSetup: () => void;
  /** Files to attach to this note: the paperclip's picker, a paste from the clipboard, or a drop onto the
   *  editor. A list because a paste or a drop can carry more than one file at once. */
  onAttach: (files: File[]) => void;
  /** Writes new bodies for notes other than this one, for a replace across notes. Optional: without it the
   *  find bar does not offer that button, rather than offering it and doing nothing. */
  onReplaceAcross?: (changes: { noteId: string; content: string }[]) => void;
  /** Runs a command through the command layer, for the find bar's replaces. Optional for the same reason
   *  the one above is: without it the bar still works, and it says so by not offering the command path. */
  onRun?: (call: CommandCall) => void;
  /** Takes back the last command. Optional, and passed only while there is something to take back: a button
   *  that is always there and sometimes does nothing is worse than one that appears when it can act. */
  onUndo?: () => void;
  /** Opens the version history panel on mount, for the note menu's "Version history" action. */
  openHistory?: boolean;
  /** The body element itself, for the window key handler: undo is the app's inside this one field and the
   *  browser's in every other, and that is decided by comparing the event target with this. */
  bodyRef?: React.RefObject<HTMLTextAreaElement | null>;
};

/** The name a note should take from its own first heading, or null when the heading is not the title line.
 *
 *  A note's stored name and its first heading are two different things, and the editor hides the header's
 *  title field while the body's first line is the note's own title line (`titleInBody`). In that state the
 *  heading is the only place the title can be read or typed, so typing there has to rename the note;
 *  otherwise a new note stayed named "Untitled" while its heading said something else, because only the
 *  list's Rename wrote the name. A `#` heading further down, or a first heading that names something else,
 *  is the user's text and changes nothing. */
export function titleFromFirstHeading(
  /** Whether the body's first heading is the note's title line, remembered from when the note opened. */
  headingIsTitle: boolean,
  content: string,
  currentTitle = "",
): string | null {
  if (!headingIsTitle) return null;
  const m = /^\uFEFF?#[ \t]+(.+?)[ \t]*\r?\n/.exec(content);
  const next = m?.[1]?.trim();
  if (!next) return null;
  return norm(next) === norm(currentTitle) ? null : next;
}

/** One button in the formatting bar. Defined once, outside Editor, so React sees the same component
 *  type on every render instead of a new one. */
function Btn({ children, onClick, label }: { children: React.ReactNode; onClick: () => void; label: string }) {
  return (
    <button aria-label={label} onMouseDown={(e) => e.preventDefault()} onClick={onClick} className="flex h-11 min-w-0 items-center justify-center rounded-md px-0.5 text-sm text-ink active:bg-line">{children}</button>
  );
}

export default function Editor({ bindings = BINDINGS, note, notes, folders, history, onRestoreVersion, onApplyEdit, onChange, onRename, onOpenTitle, onOpen, onDelete, onBack, cfg, onSetup, onAttach, onReplaceAcross, onRun, onUndo, openHistory, bodyRef }: Props) {
  const [mode, setMode] = useState<"edit" | "read">("edit");
  const [menu, setMenu] = useState(false);
  const [links, setLinks] = useState(false);
  const [hist, setHist] = useState(openHistory ?? false);
  const [ai, setAi] = useState(false);
  const [sel, setSel] = useState(0);
  /** Which row of the `/` menu is under the arrow keys, and the query Escape closed it for. Keyed by where
   *  the slash is and what has been typed after it, so another line's `/`, or one more character, opens the
   *  menu again: Escape dismisses this command, not the feature. */
  const [slashIdx, setSlashIdx] = useState(0);
  const linkMenuId = useId();
  const linkOptionId = (i: number) => `${linkMenuId}-option-${i}`;
  const [linkCursorState, setLinkCursorState] = useState<{ key: string | null; index: number }>({ key: null, index: 0 });
  const [linkDismissed, setLinkDismissed] = useState<string | null>(null);
  const linkRowRefs = useRef<(HTMLButtonElement | null)[]>([]);
  const [slashDismissed, setSlashDismissed] = useState<string | null>(null);
  const [outline, setOutline] = useState(false);
  const [find, setFind] = useState(false);
  const [title, setTitle] = useState(editableTitle(note.title, note.content));
  const ta = useRef<HTMLTextAreaElement>(null);
  const filePick = useRef<HTMLInputElement>(null);
  const back = useMemo(() => backlinks(notes, note), [notes, note]);
  // The other half of the links panel: where this note points, and who names it without linking to it.
  const out = useMemo(() => outboundLinks(notes, note), [notes, note]);
  const mentions = useMemo(() => unlinkedMentions(notes, note), [notes, note]);
  // The note is rendered in chunks, one parse at a time, so a very long note (or a note full of brackets)
  // cannot freeze the tab. The first chunk is drawn at once and the rest arrive on idle by themselves, so
  // an ordinary long note is not something the reader has to unlock; the bar only reports progress and
  // carries the fallback button.
  // Read mode draws the body without its title heading: the header above it already says the title, and two
  // large copies of one name was the note looking like two notes. Edit mode keeps the raw line, because that
  // is the text the user is editing.
  const body = useMemo(() => withoutTitleHeading(note.title, note.content), [note.title, note.content]);
  const chunks = useMemo(() => renderChunks(body), [body]);
  const [shownCount, showAtLeast] = useProgressiveChunks(chunks.length, note.id);
  const html = useMemo(
    () => (mode === "read" ? chunks.slice(0, shownCount).map((c) => renderMarkdown(c, notes)).join("") : ""),
    [mode, chunks, shownCount, notes],
  );

  // [[ autocomplete
  const before = note.content.slice(0, sel);
  const m = /\[\[([^\]\n|]*)$/.exec(before);
  const suggestions = m ? linkSuggestions(notes, note.id, m[1]) : [];
  // The menu has a cursor of its own, and the cursor is the selected row, so `aria-selected` is true of
  // exactly one row and means something. Escape closes the menu for the query that is there now; typing
  // another character opens it again at the top, which is what a person who dismissed it by accident
  // expects. The query key carries the caret, because the same text earlier in the note is a different
  // menu.
  const linkKey = m ? `${sel}:${m[1]}` : null;
  const linkOpen = m !== null && linkKey !== linkDismissed && suggestions.length > 0;
  // A new query is a new menu, so the cursor goes back to the top. Adjusted during render rather than in an
  // effect: the row the cursor is on is part of what this render shows, and an effect would paint the old
  // row selected for a frame first.
  if (linkCursorState.key !== linkKey) setLinkCursorState({ key: linkKey, index: 0 });
  const linkIdx = linkCursorState.index;
  const linkCursor = Math.min(linkIdx, Math.max(suggestions.length - 1, 0));
  const moveLink = (step: number) =>
    setLinkCursorState((s) => ({ key: s.key, index: (s.index + step + suggestions.length) % suggestions.length }));
  /** A mouse moving over a row moves the cursor to that row, which is what a pointer user expects: the
   *  highlighted row is the one under the pointer. Only a mouse: a tap fires a pointer event too, and on a
   *  phone the cursor would jump to whatever the finger passed over before the click landed. */
  const hoverLink = (i: number, pointerType: string) => {
    if (pointerType !== "mouse" || i === linkIdx) return;
    setLinkCursorState((s) => ({ key: s.key, index: i }));
  };
  useEffect(() => {
    // A cursor that walks off the end of a scrolling row of pills is a cursor nobody can see. `nearest`
    // keeps the scroll still when the row is already on screen.
    linkRowRefs.current[linkCursor]?.scrollIntoView({ block: "nearest", inline: "nearest" });
  }, [linkCursor, linkOpen]);

  // The `/` menu: only while editing, only at the start of the caret's line, and never once Escape has
  // closed it for the query that is there now. Typing another character opens it again, which is what a
  // person who dismissed it by accident expects.
  const typed = mode === "edit" ? slashAt(note.content, sel) : null;
  const typedKey = typed ? `${typed.start}:${typed.query}` : null;
  const slash = typed && typedKey !== slashDismissed ? typed : null;
  const slashList = slash ? slashItems(slash.query) : [];

  const runSlash = (item: (typeof SLASH_ITEMS)[number]) => {
    if (!slash) return;
    const next = applySlash(note.content, sel, slash, item);
    setSlashDismissed(null);
    setSlashIdx(0);
    setContent(next.text, next.caret, next.caretEnd);
  };

  /** The selection a write asked for, applied after React has put the new value in the textarea. A frame
   *  later is too late: a fast keystroke lands first, and the character goes to the end of the note. */
  const pendingSelection = useRef<{ start: number; end: number } | null>(null);
  useLayoutEffect(() => {
    const pending = pendingSelection.current;
    if (!pending || !ta.current) return;
    pendingSelection.current = null;
    ta.current.focus();
    ta.current.setSelectionRange(pending.start, pending.end);
    setSel(pending.start);
  }, [note.content]);

  /** A note's name and its first heading are two things, and in edit mode the header steps aside when the
   *  body's first line is the note's own title line (titleInBody): then that heading is the only place the
   *  title can be read or typed, so typing there has to rename the note. Without this a new note stayed
   *  named "Untitled" while its heading said something else, because only the list's Rename wrote the name.
   *  It only fires while the heading is the title line, so a `#` heading further down, or a first heading
   *  that names something else, is text and nothing more. */
  // Whether the body's first heading was the note's title line when this note was opened. It has to be
  // remembered rather than recomputed: the first keystroke in that heading is what stops it matching the
  // old name, and a rule that re-checked against the live text would stop after one character and never
  // rename anything.
  const titleInBodyRef = useRef(titleInBody(mode, note.title, note.content));
  useEffect(() => {
    titleInBodyRef.current = titleInBody(mode, note.title, note.content);
    // Only when the note or the mode changes: while typing, the note prop moves under us and that is the
    // very thing this remembers.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [note.id, mode]);

  const syncTitleFromHeading = (content: string) => {
    const next = titleFromFirstHeading(titleInBodyRef.current, content, note.title);
    if (next) onRename(next);
  };

  const setContent = (content: string, caret?: number, caretEnd?: number) => {
    onChange({ content });
    syncTitleFromHeading(content);
    if (caret !== undefined) pendingSelection.current = { start: caret, end: caretEnd ?? caret };
  };
  const insert = (left: string, right = "", placeholder = "") => {
    const el = ta.current!; const s = el.selectionStart, e = el.selectionEnd;
    const mid = note.content.slice(s, e) || placeholder;
    const next = note.content.slice(0, s) + left + mid + right + note.content.slice(e);
    setContent(next, s + left.length + mid.length);
  };
  const linePrefix = (p: string) => {
    const el = ta.current!; const s = el.selectionStart;
    const ls = note.content.lastIndexOf("\n", s - 1) + 1;
    setContent(note.content.slice(0, ls) + p + note.content.slice(ls), s + p.length);
  };
  const pick = (item: LinkSuggestion) => {
    const start = sel - m![1].length;
    const next = note.content.slice(0, start) + item.insert + "]]" + note.content.slice(sel);
    // Past the closing brackets, so the next character is after the link and not inside it. The alias row is
    // the one exception: there the caret belongs where the visible text goes, before `]]`.
    const caret = start + item.insert.length + (item.caretBeforeClose ? 0 : 2);
    setContent(next, caret);
  };
  /** Applies an AI result as an edit to this note, never as a replacement of it. The note has to be the
   *  one the person asked about, the current text is written as a version first so there is a way back,
   *  and only then is the result added. */
  const applyAssist = async (text: string, where: "top" | "end", seen: AssistSeen) => {
    const refusal = assistRefusal(note, seen);
    if (refusal) return { ok: false as const, reason: refusal };
    try {
      await recordRevision(note);
    } catch {
      return { ok: false as const, reason: "A version of this note could not be saved, so nothing was applied. Try again in a moment." };
    }
    // the write itself refuses if the note moved while the version was being written
    return onApplyEdit(note.id, seen, (n) => ({ ...n, content: withAssistText(n.content, text, where) }));
  };

  // One export implementation, shared with the note menu in the sidebar.
  const download = () => downloadNote(note);

  // Through the same non-prose mask the link scanner uses: a `#` line inside a fenced code block is code,
  // not a heading, and listing it here was a bug the outline could be jumped to but the note had no such
  // place to go.
  const headings = useMemo(() => headingsIn(note.content), [note.content]);

  /** ⌘F and ⇧⌘F open the find bar, Esc closes it. Resolved through the same table App uses, so the
   *  shortcut cannot drift from the one the palette shows. Only the commands this component owns are
   *  acted on; the rest are left to whoever else is listening. */
  useEffect(() => {
    const h = (e: KeyboardEvent) => {
      const binding = resolve(
        { key: e.key, metaKey: e.metaKey, ctrlKey: e.ctrlKey, shiftKey: e.shiftKey, altKey: e.altKey, isComposing: e.isComposing },
        "textField",
        bindings,
      );
      if (binding?.command === "find.open" || binding?.command === "find.replaceAll") { e.preventDefault(); setFind(true); return; }
      if (binding?.command === "panel.close" && find) { e.preventDefault(); setFind(false); }
    };
    window.addEventListener("keydown", h);
    return () => window.removeEventListener("keydown", h);
  }, [find, bindings]);

  const jumpTo = (offset: number) => {
    setMode("edit");
    requestAnimationFrame(() => {
      ta.current?.focus();
      ta.current?.setSelectionRange(offset, offset);
      setSel(offset);
      ta.current?.scrollIntoView({ block: "center" });
    });
    setOutline(false);
  };

  return (
    <div className="relative flex h-full flex-col bg-panel">
      {/* The header is the title and the meta line, and nothing else: every control lives on the island at
          the foot of the sheet, which is what made the note screen stop looking like the old one. */}
      <header className="safe-t flex items-center gap-[var(--gap-2)] px-[var(--gap-4)] pb-[var(--gap-2)] pt-[max(var(--gap-5),var(--safe-top))] md:mx-auto md:w-full md:max-w-[var(--measure)] md:px-0">
        <div className="min-w-0 flex-1" dir={textDirection(note.title)}>
          {titleInHeader(mode, note.title, note.content) ? (
          <input
            value={title} dir="auto" aria-label="Note title" placeholder="Untitled"
            onChange={(e) => setTitle(e.target.value)}
            onBlur={() => { if (title.trim() && title !== note.title) onRename(title.trim()); else setTitle(note.title); }}
            onKeyDown={(e) => e.key === "Enter" && (e.target as HTMLInputElement).blur()}
            className="title-display w-full min-w-[6rem] bg-transparent px-2 font-semibold outline-none md:px-0"
          />
          ) : null}
          {/* The line under the title: where the note lives and when it last changed. Wide screens only -
              on a phone the title keeps the size it has today, and the phone's own pass gives it the rest. */}
          <div className="meta-line mt-1 flex items-center gap-2 px-2 md:px-0">
            <span dir="auto">{note.folder || "Unfiled"}</span>
            <span aria-hidden="true">·</span>
            <span>edited <bdi>{formatDay(note.updated)}</bdi></span>
          </div>
        </div>
      </header>

      {ai && (
        <AssistSheet note={note} notes={notes} cfg={cfg} onClose={() => setAi(false)} onSetup={() => { setAi(false); onSetup(); }}
          onInsert={applyAssist}
          onLink={(t) => onChange({ content: note.content.replace(/\s+$/, "") + `\n\nSee also: [[${t}]]\n` })} />
      )}
      {links && (
        <div role="region" aria-label="Links" className="max-h-56 overflow-auto border-b border-line bg-panel px-4 py-2 text-sm">
          <div className="mb-1 text-xs uppercase tracking-wide text-dim">Links from this note</div>
          {out.length === 0 && <div className="text-dim">No links yet. Type [[ to link another note.</div>}
          {out.map((l) => (l.note
            ? <button key={l.title} onClick={() => onOpen(l.note!.id)} className="block py-1 text-accent">{l.title}</button>
            // A target with no note is a note not written yet, which is worth showing rather than hiding.
            : <div key={l.title} className="flex items-center gap-2 py-1 text-dim"><span className="min-w-0 flex-1 truncate">{l.title}</span><span className="shrink-0 text-xs">not written yet</span></div>))}

          <div className="mb-1 mt-3 text-xs uppercase tracking-wide text-dim">Linked from</div>
          {back.length === 0 && <div className="text-dim">No notes link here yet. Use [[{note.title}]] in another note.</div>}
          {back.map((b) => <button key={b.id} onClick={() => onOpen(b.id)} className="block py-1 text-accent">{b.title}</button>)}

          <div className="mb-1 mt-3 text-xs uppercase tracking-wide text-dim">Mentions</div>
          {mentions.length === 0
            ? <div className="text-dim">No other note names this one without linking to it.</div>
            : mentions.map((m) => <button key={m.id} onClick={() => onOpen(m.id)} className="block py-1 text-accent">{m.title}</button>)}
        </div>
      )}

      {hist && (
        <div className="max-h-56 overflow-auto border-b border-line bg-panel px-4 py-2 text-sm">
          <div className="mb-1 text-xs uppercase tracking-wide text-dim">Version history</div>
          {history.length === 0 && <div className="text-dim">No earlier versions yet. A version is saved each time you open this note to edit it.</div>}
          {history.map((h) => (
            <div key={h.at} className="flex items-center gap-2 py-1">
              <span className="min-w-0 flex-1 truncate text-dim" dir="auto">{new Date(h.at).toLocaleString()} · {h.title}</span>
              <button onClick={() => onRestoreVersion(h.at)} className="shrink-0 rounded-md bg-line px-2.5 py-1 text-xs text-accent">Restore</button>
            </div>
          ))}
        </div>
      )}

      {outline && (
        <div className="max-h-48 overflow-auto border-b border-line bg-panel px-4 py-2 text-sm">
          <div className="mb-1 text-xs uppercase tracking-wide text-dim">Outline</div>
          {headings.length === 0 && <div className="text-dim">No headings yet. Start a line with # to add one.</div>}
          {headings.map((h, i) => (
            <button key={i} onClick={() => jumpTo(h.offset)} className="block w-full truncate py-1 text-start text-ink active:bg-line" style={{ paddingInlineStart: (h.level - 1) * 12 }} dir="auto">{h.text}</button>
          ))}
        </div>
      )}

      {find && (
        <FindBar
          note={note} notes={notes}
          onSelect={(range) => {
            setMode("edit");
            requestAnimationFrame(() => {
              ta.current?.focus();
              ta.current?.setSelectionRange(range.start, range.end);
              setSel(range.start);
              ta.current?.scrollIntoView({ block: "center" });
            });
          }}
          onReplaceAcross={onReplaceAcross}
          onRun={onRun}
          onClose={() => setFind(false)}
        />
      )}

      {mode === "edit" ? (
        <>
          <textarea
            ref={(el) => { ta.current = el; if (bodyRef) bodyRef.current = el; }} value={note.content} dir="auto" spellCheck={false}
            onChange={(e) => { onChange({ content: e.target.value }); syncTitleFromHeading(e.target.value); setSel(e.target.selectionStart); }}
            onSelect={(e) => setSel((e.target as HTMLTextAreaElement).selectionStart)}
            onKeyDown={(e) => {
              // The `/` menu owns the arrows, Enter and Escape only while it is open, and only while there
              // is something to choose: otherwise a note whose line starts with a slash would stop taking
              // new lines. It is checked first, and it keeps the keys it does not use, because the two
              // menus are never open on the same caret.
              if (slash && slashList.length) {
                if (e.key === "ArrowDown") { e.preventDefault(); setSlashIdx((i) => (i + 1) % slashList.length); return; }
                if (e.key === "ArrowUp") { e.preventDefault(); setSlashIdx((i) => (i - 1 + slashList.length) % slashList.length); return; }
                if (e.key === "Enter" || e.key === "Tab") { e.preventDefault(); runSlash(slashList[Math.min(slashIdx, slashList.length - 1)]); return; }
                if (e.key === "Escape") { e.preventDefault(); setSlashDismissed(typedKey); }
                return;
              }
              // The `[[` menu, on the same terms: only while it is open, and only the keys it uses.
              if (!linkOpen) return;
              if (e.key === "ArrowDown") { e.preventDefault(); moveLink(1); return; }
              if (e.key === "ArrowUp") { e.preventDefault(); moveLink(-1); return; }
              if (e.key === "Enter" || e.key === "Tab") { e.preventDefault(); pick(suggestions[linkCursor]); return; }
              if (e.key === "Escape") { e.preventDefault(); setLinkDismissed(linkKey); }
            }}
            onPaste={(e) => {
              const files = Array.from(e.clipboardData?.files ?? []);
              if (!files.length) return;
              // A clipboard can carry both: copying from a document or a chat app gives text and an image.
              // Taking the paste over whenever a file was present threw the text away, so the text is
              // inserted here, at the caret, and the files are attached beside it.
              const text = e.clipboardData?.getData("text/plain") ?? "";
              e.preventDefault();
              if (text) insert(text);
              onAttach(files);
            }}
            onDrop={(e) => {
              const files = Array.from(e.dataTransfer?.files ?? []);
              if (!files.length) return;
              // Without this the browser opens the dropped file and the note is left behind.
              e.preventDefault();
              onAttach(files);
            }}
            onDragOver={(e) => { if (e.dataTransfer?.types.includes("Files")) e.preventDefault(); }}
            // A screenshot is on the clipboard, or a file is dragged in: both are the ordinary way to get
            // one into a note, and neither existed. Only files are handled here, so pasting text keeps the
            // browser's own behaviour (including the undo stack that comes with it).

            placeholder="Start writing… link notes with [[double brackets]]"
            // The caret stays in the textarea while the menu is open, so the row the cursor is on has to be
            // announced from here: a screen reader follows `aria-activedescendant`, and without it the
            // arrows move a selection the reader never hears. `aria-controls` names the list being driven.
            aria-activedescendant={linkOpen ? linkOptionId(linkCursor) : undefined}
            aria-controls={linkOpen ? linkMenuId : undefined}
            className="min-h-0 flex-1 resize-none bg-transparent p-4 pb-[var(--island-clearance)] font-mono text-[15px] leading-7 outline-none md:mx-auto md:w-full md:max-w-[var(--measure)] md:px-0"
          />
          {slash && slashList.length > 0 && (
            <div className="max-h-56 overflow-auto border-t border-line bg-panel py-1" role="listbox" aria-label="Insert">
              {slashList.map((item, i) => (
                <button
                  key={item.id}
                  role="option"
                  aria-selected={i === slashIdx}
                  // onMouseDown, not onClick: a click that lands after the textarea has lost the caret
                  // would insert at the wrong place.
                  onMouseDown={(e) => { e.preventDefault(); runSlash(item); }}
                  className={`flex w-full items-center gap-2 px-3 py-2 text-start text-sm ${i === slashIdx ? "bg-line text-ink" : "text-dim"}`}
                >
                  <span className="min-w-0 flex-1 truncate">{item.label}</span>
                  <span className="shrink-0 font-mono text-xs text-dim">{item.hint}</span>
                </button>
              ))}
            </div>
          )}
          {linkOpen && (
            // Named, because a suggestion pill and a sidebar note row can carry the same title and a reader
            // (or a test) has to be able to tell which one it is. A listbox with a real cursor: the arrows
            // move it, Enter takes it, Escape closes the menu, and `aria-selected` is true of the row the
            // cursor is on, so it reports a state that exists.
            <div id={linkMenuId} role="listbox" aria-label="Link to a note" className="flex gap-2 overflow-x-auto border-t border-line bg-panel px-2 py-2">
              {suggestions.map((s, i) => (
                <button
                  key={s.key}
                  id={linkOptionId(i)}
                  ref={(el) => { linkRowRefs.current[i] = el; }}
                  role="option"
                  aria-selected={i === linkCursor}
                  onMouseDown={(e) => e.preventDefault()}
                  onPointerMove={(e) => hoverLink(i, e.pointerType)}
                  onClick={() => pick(s)}
                  title={s.hint}
                  className={`shrink-0 rounded-full px-3 py-1.5 text-sm ${i === linkCursor ? "bg-accent text-on-accent" : "bg-line text-accent-ink"}`}
                >{s.label}</button>
              ))}
            </div>
          )}
        </>
      ) : (
        <>
        {chunks.length > shownCount && (
          <div className="flex items-center gap-2 border-b border-line bg-panel px-4 py-2 text-xs text-dim">
            <span className="min-w-0 flex-1">This note is long, so it is drawn in parts: {shownCount} of {chunks.length} so far.</span>
            <button onClick={() => showAtLeast(chunks.length)} className="shrink-0 rounded-md bg-line px-2 py-1 text-accent">Draw the rest now</button>
          </div>
        )}
        <div
          className="prose-md min-h-0 flex-1 overflow-auto p-4 pb-[var(--island-clearance)] md:mx-auto md:w-full md:max-w-[var(--measure)] md:px-0" dir="auto"
          onClick={(e) => {
            const el = (e.target as HTMLElement).closest("[data-wiki]");
            const w = el?.getAttribute("data-wiki");
            if (w) { e.preventDefault(); onOpenTitle(w); }
          }}
          onKeyDown={(e) => { if (e.key === "Enter") { const w = (e.target as HTMLElement).getAttribute?.("data-wiki"); if (w) onOpenTitle(w); } }}
          dangerouslySetInnerHTML={{ __html: html }}
        />
        </>
      )}

      {/* The note's controls, on one island over the sheet: back, links, outline, attach, more, the AI chip
          as a tint rather than a fill, and the one primary action. It reads as one more floating sheet - the
          panel fill, the island shadow and a hairline - and the menu opens upward because the island is at
          the foot of the screen. */}
      <div className="pointer-events-none absolute inset-x-0 bottom-[max(var(--gap-4),env(safe-area-inset-bottom))] z-20 flex justify-center px-[var(--gap-3)]">
        <div className={`pointer-events-auto flex w-fit max-w-full flex-col border border-line bg-panel p-1.5 shadow-[var(--shadow-island)] transition-[border-radius] duration-[var(--motion-standard)] ease-[var(--ease)] ${mode === "edit" ? "rounded-[var(--radius-island)]" : "rounded-full"}`}>
          {/* The writing tools live on the island itself, in the modes where someone is writing. There is
              one bar, not two: anything useful while writing is here, and nothing is left behind in a second
              surface. They wrap rather than scroll, because a horizontal scroller hides tools with no sign
              that anything is hidden. */}
          {mode === "edit" && (
            <div role="toolbar" aria-label="Formatting" className="island-tools mb-1.5 flex flex-col gap-0.5 border-b border-line pb-1.5">
              {/* Two rows of seven, one per group: the text first, the blocks under it, a hairline between
                  them. Seven fits at 390 wide with a 44px touch target and a 2px gap, so the island stays two
                  rows tall and no row is left half empty. */}
              <div className="grid grid-cols-7 items-center gap-0.5">
                <Btn label="Bold" onClick={() => insert("**", "**", "bold")}><b>B</b></Btn>
                {/* A slanted capital I: at this size a plain italic serif I reads as a slash. */}
                <Btn label="Italic" onClick={() => insert("*", "*", "italic")}><span className="inline-block -skew-x-12 font-serif">I</span></Btn>
                <Btn label="Strikethrough" onClick={() => insert("~~", "~~", "text")}><s>S</s></Btn>
                <Btn label="Inline code" onClick={() => insert("`", "`", "code")}>{"</>"}</Btn>
                <Btn label="Link" onClick={() => insert("[[", "]]")}>[[ ]]</Btn>
                <Btn label="Math" onClick={() => insert("$", "$", "x")}>∑</Btn>
                <Btn label="Image" onClick={() => insert("![", "](url)", "alt")}>▣</Btn>
              </div>
              <div aria-hidden="true" className="mx-auto h-px w-[92%] bg-line" />
              <div className="grid grid-cols-7 items-center gap-0.5">
                <Btn label="Heading 1" onClick={() => linePrefix("# ")}>H1</Btn>
                <Btn label="Heading 2" onClick={() => linePrefix("## ")}>H2</Btn>
                <Btn label="Heading 3" onClick={() => linePrefix("### ")}>H3</Btn>
                <Btn label="List" onClick={() => linePrefix("- ")}>•</Btn>
                <Btn label="Numbered list" onClick={() => linePrefix("1. ")}>1.</Btn>
                <Btn label="Task" onClick={() => linePrefix("- [ ] ")}>☐</Btn>
                <Btn label="Quote" onClick={() => linePrefix("> ")}>❝</Btn>
              </div>
            </div>
          )}
          <div className="flex items-center gap-[var(--gap-1)]">
          <button onClick={onBack} aria-label="Back to notes" className="flex h-[var(--ctl-3)] w-[var(--ctl-3)] shrink-0 items-center justify-center rounded-full text-dim active:bg-line md:h-[var(--ctl-2)] md:w-[var(--ctl-2)]"><BackIcon size={20} /></button>
          {/* Only when there is something to undo, so it cannot sit there dead. Its name is not just
              "Undo": the toast bar has one of those, and two buttons with one name is one too many. */}
          {onUndo && <button onClick={onUndo} aria-label="Undo last change" className="flex h-[var(--ctl-3)] w-[var(--ctl-3)] shrink-0 items-center justify-center rounded-full text-dim active:bg-line md:h-[var(--ctl-2)] md:w-[var(--ctl-2)]">↶</button>}
          <button onClick={() => setLinks(!links)} aria-label="Links and backlinks" aria-pressed={links} className={`flex h-[var(--ctl-3)] w-[var(--ctl-3)] shrink-0 items-center justify-center rounded-full active:bg-line md:h-[var(--ctl-2)] md:w-[var(--ctl-2)] ${links ? "bg-[rgb(var(--sunken))] text-ink" : "text-dim"}`}><LinkIcon size={18} /></button>
          <button onClick={() => setOutline(!outline)} aria-label="Outline" aria-pressed={outline} className={`flex h-[var(--ctl-3)] w-[var(--ctl-3)] shrink-0 items-center justify-center rounded-full active:bg-line md:h-[var(--ctl-2)] md:w-[var(--ctl-2)] ${outline ? "bg-[rgb(var(--sunken))] text-ink" : "text-dim"}`}><OutlineIcon size={18} /></button>
          <button onClick={() => filePick.current?.click()} aria-label="Attach file" className="flex h-[var(--ctl-3)] w-[var(--ctl-3)] shrink-0 items-center justify-center rounded-full text-dim active:bg-line md:h-[var(--ctl-2)] md:w-[var(--ctl-2)]"><AttachIcon size={18} /></button>
          <input ref={filePick} type="file" hidden onChange={(e) => { const files = Array.from(e.target.files ?? []); if (files.length) onAttach(files); e.target.value = ""; }} />
          <div className="relative">
            <button onClick={() => setMenu(!menu)} aria-label="More" aria-expanded={menu} className={`flex h-[var(--ctl-3)] w-[var(--ctl-3)] shrink-0 items-center justify-center rounded-full active:bg-line md:h-[var(--ctl-2)] md:w-[var(--ctl-2)] ${menu ? "bg-[rgb(var(--sunken))] text-ink" : "text-dim"}`}><MoreIcon size={18} /></button>
            {menu && (
              <div className="absolute bottom-[calc(100%+var(--gap-2))] end-0 z-30 w-56 rounded-xl border border-line bg-panel p-2 shadow-[var(--shadow-island)]">
                <label className="block px-2 py-1 text-xs text-dim">Folder</label>
                <select value={note.folder} onChange={(e) => { onChange({ folder: e.target.value }); setMenu(false); }} className="mb-1 w-full rounded bg-bg p-2 text-sm">
                  <option value="">(root)</option>
                  {folders.map((f) => <option key={f} value={f}>{f}</option>)}
                </select>
                <button onClick={() => { setHist(!hist); setMenu(false); }} className="block w-full rounded px-2 py-2 text-start text-sm active:bg-line">Version history ({history.length})</button>
                <button onClick={() => { insert("```\n", "\n```", "code"); setMenu(false); }} className="block w-full rounded px-2 py-2 text-start text-sm active:bg-line">Code block</button>
                <button onClick={() => { download(); setMenu(false); }} className="block w-full rounded px-2 py-2 text-start text-sm active:bg-line">Download .md</button>
                <button onClick={() => { if (confirm(`Move "${note.title}" to Trash? You can restore it from the trash.`)) onDelete(); }} className="block w-full rounded px-2 py-2 text-start text-sm text-red-400 active:bg-line">Move to Trash</button>
              </div>
            )}
          </div>
          <span aria-hidden="true" className="mx-0.5 h-6 w-px shrink-0 bg-line" />
          <button onClick={() => setAi(true)} className="flex h-[var(--ctl-3)] shrink-0 items-center gap-1.5 rounded-full bg-[rgb(var(--accent)/0.12)] px-[var(--gap-2)] text-sm font-medium text-accent active:opacity-90 md:h-[var(--ctl-2)]"><AIMark size={18} animate={false} /><span className="hidden md:inline">AI</span></button>
          <button onClick={() => setMode(mode === "edit" ? "read" : "edit")} className="flex h-[var(--ctl-3)] shrink-0 items-center rounded-full bg-accent px-[var(--gap-4)] text-sm font-semibold text-[rgb(var(--on-accent))] active:opacity-90 md:h-[var(--ctl-2)]">{mode === "edit" ? "Read" : "Edit"}</button>
          </div>
        </div>
      </div>
    </div>
  );
}
