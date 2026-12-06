"use client";
import { useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from "react";
import { SLASH_ITEMS, applySlash, slashAt, slashItems } from "@/lib/slash";
import { Note, backlinks, editableTitle, norm, safeFileName, textDirection, titleInBody, titleInHeader, stripTitleHeading } from "@/lib/notes";
import { outboundLinks, unlinkedMentions } from "@/lib/link-panels";
import { headingsIn } from "@/lib/headings";
import { linkSuggestions, type LinkSuggestion } from "@/lib/link-suggest";
import { renderChunks, renderMarkdown } from "@/lib/markdown";
import { headingElement, scrollToHeading } from "@/lib/anchors";
import { toggleTaskAt } from "@/lib/tasks";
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
  /** A link that names a section of another note: that note opens for reading, because landing on a
   *  section is a reading destination. A plain link opens a note the way opening one always does. */
  onOpenHeadingTitle?: (title: string, heading: string) => void;
  /** A heading a link asked for before this note was on screen. It lives above the editor because opening
   *  another note remounts it, and a ref would not survive that. Cleared through `onHeadingDone`. */
  pendingHeading?: { title: string; heading: string } | null;
  onHeadingDone?: () => void;
  /** Which surface a freshly mounted editor starts on. */
  initialMode?: "edit" | "read";
  onOpen: (id: string) => void;
  onDelete: () => void;
  onDuplicate?: () => void;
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
  /** Whether this note is a favourite, and the toggle for it. The toggle is not wired to storage yet: the
   *  data layer owns that, and until it lands the star keeps its own state so the two marks can be seen. */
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

/** The writing bar's icon family: one 20x20 box, one stroke weight, round joins, and no filled shape
 *  anywhere. A letter is drawn as a letter because that is the convention for bold, italic and headings,
 *  but it sits in the same box and on the same line as the drawn ones, so the row reads as one set of
 *  marks rather than three kinds. */
const STROKE = {
  fill: "none",
  stroke: "currentColor",
  strokeWidth: 1.5,
  strokeLinecap: "round",
  strokeLinejoin: "round",
} as const;

function Glyph({ children, nudge = 0 }: { children: React.ReactNode; nudge?: number }) {
  return (
    <span className="flex h-5 w-5 items-center justify-center" style={nudge ? { transform: `translateY(${nudge}px)` } : undefined}>
      {children}
    </span>
  );
}

/** Brackets for a link, a pair of chevrons for inline code: the same stroke, so neither reads heavier. */
function LinkGlyph() {
  return (
    <Glyph>
      <svg viewBox="0 0 20 20" className="h-5 w-5" aria-hidden="true">
        <path d="M5.6 5H3.6v10h2M8.6 5H6.6v10h2M11.4 5h2v10h-2M14.4 5h2v10h-2" {...STROKE} />
      </svg>
    </Glyph>
  );
}

function CodeGlyph() {
  return (
    <Glyph>
      <svg viewBox="0 0 20 20" className="h-5 w-5" aria-hidden="true">
        <path d="M7.8 6.2 4 10l3.8 3.8M12.2 6.2 16 10l-3.8 3.8" {...STROKE} />
      </svg>
    </Glyph>
  );
}

/** A picture, not a square: a frame with a horizon and a sun. The checklist is the square in this row, and
 *  two squares at 44px read as the same tool. */
function ImageGlyph() {
  return (
    <Glyph>
      <svg viewBox="0 0 20 20" className="h-5 w-5" aria-hidden="true">
        <rect x="3.2" y="4.6" width="13.6" height="10.8" rx="2" {...STROKE} />
        <circle cx="7.6" cy="8.2" r="1.1" {...STROKE} />
        <path d="M4 13.4 8 9.6l2.9 2.8 2.1-2 3 2.9" {...STROKE} />
      </svg>
    </Glyph>
  );
}

function TaskGlyph() {
  return (
    <Glyph>
      <svg viewBox="0 0 20 20" className="h-5 w-5" aria-hidden="true">
        <rect x="3.6" y="3.6" width="12.8" height="12.8" rx="3" {...STROKE} />
        <path d="M7 10.2l2.2 2.2 3.9-4.4" {...STROKE} />
      </svg>
    </Glyph>
  );
}

function MathGlyph() {
  return (
    <Glyph>
      <svg viewBox="0 0 20 20" className="h-5 w-5" aria-hidden="true">
        <path d="M13.6 5.2H6.9l4 4.8-4 4.8h6.7" {...STROKE} />
      </svg>
    </Glyph>
  );
}

function QuoteGlyph() {
  return (
    <Glyph>
      <svg viewBox="0 0 20 20" className="h-5 w-5" aria-hidden="true">
        <path d="M8.2 6.4C6.2 7.2 5 8.8 5 10.9c0 1.7.9 2.7 2.3 2.7 1.2 0 2-.9 2-2s-.8-1.9-1.8-1.9c-.2 0-.4 0-.5.1.2-.9 1-1.6 1.9-2zM15.2 6.4c-2 .8-3.2 2.4-3.2 4.5 0 1.7.9 2.7 2.3 2.7 1.2 0 2-.9 2-2s-.8-1.9-1.8-1.9c-.2 0-.4 0-.5.1.2-.9 1-1.6 1.9-2z" {...STROKE} />
      </svg>
    </Glyph>
  );
}

function BulletGlyph() {
  return (
    <Glyph>
      <svg viewBox="0 0 20 20" className="h-5 w-5" aria-hidden="true">
        <circle cx="5.6" cy="7" r="1.1" {...STROKE} />
        <circle cx="5.6" cy="13" r="1.1" {...STROKE} />
        <path d="M9.4 7h5.4M9.4 13h5.4" {...STROKE} />
      </svg>
    </Glyph>
  );
}

function NumberGlyph() {
  return (
    <Glyph>
      <svg viewBox="0 0 20 20" className="h-5 w-5" aria-hidden="true">
        <path d="M4.2 6.2 5.6 5.4v4.4M3.9 13.4h3.2l-1.9-2.2c1.4-.2 2-.9 2-1.9 0-1.1-.8-1.7-1.9-1.7-.7 0-1.2.2-1.6.6" {...STROKE} />
        <path d="M11.4 7.6h5M11.4 12.8h5" {...STROKE} />
      </svg>
    </Glyph>
  );
}

/** Share: an arrow leaving a tray, in the same 20 box and the same single stroke as the rest of the
 *  family - not a rounded square with a plus, which is what it replaced. */
function ShareGlyph() {
  return (
    <Glyph>
      <svg viewBox="0 0 20 20" className="h-5 w-5" aria-hidden="true">
        <path d="M10 2.9v9.3M6.7 6.2 10 2.9l3.3 3.3" {...STROKE} />
        <path d="M5.3 9.7H3.7v7.4h12.6V9.7h-1.6" {...STROKE} />
      </svg>
    </Glyph>
  );
}

/** A letter, drawn as a letter: bold, italic and headings are read as letters everywhere. It sits in the
 *  same 20x20 box as the drawn marks so the row has one optical line. */
function LetterGlyph({ children, nudge = 0 }: { children: React.ReactNode; nudge?: number }) {
  return (
    <Glyph nudge={nudge}>
      <span className="text-[13.5px] font-semibold leading-none tracking-tight">{children}</span>
    </Glyph>
  );
}

/** One button in the formatting bar. Defined once, outside Editor, so React sees the same component
 *  type on every render instead of a new one. */
function Btn({ children, onClick, label }: { children: React.ReactNode; onClick: () => void; label: string }) {
  return (
    <button aria-label={label} onMouseDown={(e) => e.preventDefault()} onClick={onClick} className="flex h-11 min-w-0 items-center justify-center rounded-md px-0.5 text-sm text-ink active:bg-line">{children}</button>
  );
}

// One shape for every control in the bar: a 44 touch target, one optical centre, no fixed width so the
// row can be seven across on a 390 screen without clipping the primary button.
const NAVBTN = "flex h-11 w-11 min-w-0 shrink-0 items-center justify-center rounded-full text-dim active:bg-line";
const ONSTATE = "bg-[rgb(var(--sunken))] text-ink";
const MENUITEM = "block w-full rounded px-2 py-2 text-start text-sm active:bg-line";
const MENUDIV = "my-1 h-px bg-line";

export default function Editor({ bindings = BINDINGS, note, notes, folders, history, onRestoreVersion, onApplyEdit, onChange, onRename, onOpenTitle, onOpenHeadingTitle, initialMode, pendingHeading, onHeadingDone, onOpen, onDelete, onDuplicate, onBack, cfg, onSetup, onAttach, onReplaceAcross, onRun, onUndo, openHistory, bodyRef }: Props) {
  const [mode, setMode] = useState<"edit" | "read">(initialMode ?? "edit");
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
  // is the text the user is editing. The cut is measured, not recomputed: a task box carries the offset of
  // its own marker in the note, so an offset taken in the body has to move back by what the cut removed.
  const { body, removed } = useMemo(() => stripTitleHeading(note.title, note.content), [note.title, note.content]);
  const chunks = useMemo(() => renderChunks(body), [body]);
  // Where each part starts in the note. A task checkbox carries the offset of its own marker, so a part
  // that numbered from its first character would point the click at the wrong marker.
  const chunkStarts = useMemo(() => {
    const starts: number[] = [];
    for (let i = 0, at = 0; i < chunks.length; i++) {
      starts.push(at);
      at += chunks[i].length;
    }
    return starts;
  }, [chunks]);
  const [shownCount, showAtLeast] = useProgressiveChunks(chunks.length, note.id);
  const html = useMemo(
    () =>
      mode === "read"
        ? chunks
            .slice(0, shownCount)
            .map((c, i) => renderMarkdown(c, notes, { charOffset: removed + chunkStarts[i], tasks: "live" }))
            .join("")
        : "",
    [mode, chunks, chunkStarts, removed, shownCount, notes],
  );
  /** The reading container, which is what a heading link scrolls and what a task click edits through. */
  const readRef = useRef<HTMLDivElement>(null);
  const [jumpTick, setJumpTick] = useState(0);
  const jumpTries = useRef(0);

  // A heading named by a link in another note. The note has to be on screen, and the section drawn, before
  // there is anything to scroll to: the jump is retried after every render, and asks for the rest of a note
  // that is still arriving in parts. A heading the note does not have is dropped rather than invented.
  // A heading named by a link in another note. The note has to be on screen, and the section drawn, before
  // there is anything to scroll to; the request lives above this component because opening a note remounts
  // it. A request for a different note, or one made while the person is writing, is dropped rather than
  // fired late.
  useEffect(() => {
    const pending = pendingHeading;
    if (!pending) return;
    if (mode !== "read" || norm(note.title) !== norm(pending.title)) { onHeadingDone?.(); jumpTries.current = 0; return; }
    const root = readRef.current;
    if (!root) return;
    if (!headingElement(root, pending.heading) && chunks.length > shownCount) { showAtLeast(chunks.length); return; }
    const raf = requestAnimationFrame(() => {
      const el = headingElement(root, pending.heading);
      if (!el) { onHeadingDone?.(); jumpTries.current = 0; return; }
      scrollToHeading(root, pending.heading);
      const band = root.getBoundingClientRect();
      const box = el.getBoundingClientRect();
      const landed = box.top >= band.top - 1 && box.top < band.bottom - 1;
      if (landed || ++jumpTries.current > 4) { onHeadingDone?.(); jumpTries.current = 0; }
      else setJumpTick((n) => n + 1);
    });
    return () => cancelAnimationFrame(raf);
  }, [note.id, note.title, mode, html, chunks.length, shownCount, showAtLeast, pendingHeading, onHeadingDone, jumpTick]);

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
  // Share is a sheet, not a second row of icons: the row stays seven. A link to a note would need a
  // route that opens a note by id and this app has none, so the sheet carries the note's text and its
  // .md file, and the phone's own share sheet only where the browser has one.
  const [share, setShare] = useState(false);
  const [copied, setCopied] = useState(false);
  const [canShare, setCanShare] = useState(false);
  useEffect(() => {
    setCanShare(typeof navigator !== "undefined" && typeof navigator.share === "function");
  }, []);
  const copyMarkdown = async () => {
    try {
      await navigator.clipboard.writeText(note.content);
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    } catch {
      setCopied(false);
    }
  };
  const nativeShare = () => {
    if (typeof navigator === "undefined" || typeof navigator.share !== "function") return;
    navigator.share({ title: note.title, text: note.content }).catch(() => {});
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

  // The clearance under the note belongs to whichever element is last in the column: the textarea when
  // nothing is open, the strip when one is. As a margin on the textarea it is space the textarea can give
  // up; as padding it set a floor under the textarea's own height (padding cannot be shorter than
  // itself), so a taller island squeezed the strip above it.
  const stripOpen = (slash && slashList.length > 0) || linkOpen;

  // The island's height is measured rather than assumed, because the foot clearance is derived from it
  // (`--island-h` in globals.css): the menu strips sit in the column above the island, and a clearance
  // shorter than the island put their lower rows under it, where the island took the pointer instead of
  // the row. Measuring the island's own box keeps that clearance right whenever the bar changes height.
  const islandRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const el = islandRef.current;
    if (!el || typeof ResizeObserver === "undefined") return;
    const root = document.documentElement;
    // The stylesheet's own value is the floor: the island is only ever measured as taller, never shorter,
    // so the space the note reserves is the taller of the two states and does not shrink in read mode.
    let measured = parseFloat(getComputedStyle(root).getPropertyValue("--island-h")) || 0;
    const measure = () => {
      const h = Math.ceil(el.getBoundingClientRect().height);
      if (h > measured) {
        measured = h;
        root.style.setProperty("--island-h", `${h}px`);
      }
    };
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => {
      ro.disconnect();
      root.style.removeProperty("--island-h");
    };
  }, []);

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
            className={`${stripOpen ? "" : "mb-[var(--island-clearance)]"} min-h-0 flex-1 resize-none bg-transparent p-4 font-mono text-[15px] leading-7 outline-none md:mx-auto md:w-full md:max-w-[var(--measure)] md:px-0`}
          />
          {slash && slashList.length > 0 && (
            <div className="mb-[var(--island-clearance)] max-h-56 shrink-0 overflow-auto border-t border-line bg-panel py-1" role="listbox" aria-label="Insert">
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
            <div id={linkMenuId} role="listbox" aria-label="Link to a note" className="mb-[var(--island-clearance)] flex shrink-0 gap-2 overflow-x-auto border-t border-line bg-panel px-2 py-2">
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
          ref={readRef}
          className="prose-md min-h-0 flex-1 overflow-auto p-4 pb-[var(--island-clearance)] md:mx-auto md:w-full md:max-w-[var(--measure)] md:px-0" dir="auto"
          onClick={(e) => {
            // A task box is the one click in a rendered note that writes to the note. The renderer put the
            // offset of the box's own marker on it (`data-task`), and the note is what changes: the box is
            // redrawn from the new text. The DOM box is not allowed to flip first, because a toggle that
            // refuses - a frame behind the text, a marker that is not a task - would otherwise leave a tick
            // on screen the note never took.
            const box = (e.target as HTMLElement).closest?.("input[data-task]");
            if (box) {
              e.preventDefault();
              const at = Number(box.getAttribute("data-task"));
              const next = Number.isFinite(at) ? toggleTaskAt(note.content, at) : null;
              if (next !== null) onChange({ content: next });
              return;
            }
            const el = (e.target as HTMLElement).closest("[data-wiki]");
            const w = el?.getAttribute("data-wiki");
            if (w) {
              e.preventDefault();
              const heading = el?.getAttribute("data-wiki-heading");
              // A link that names a section of this note scrolls here. A link that names a section of
              // another note has to open that note first, and there is nothing to scroll to until it has
              // rendered, so the jump waits for the note to arrive (see the effect below).
              if (heading && norm(w) === norm(note.title)) scrollToHeading(readRef.current ?? document, heading);
              else if (heading && onOpenHeadingTitle) onOpenHeadingTitle(w, heading);
              else onOpenTitle(w);
            }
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
        <div ref={islandRef} className={`pointer-events-auto flex w-fit max-w-full flex-col border border-line bg-panel p-1.5 shadow-[var(--shadow-island)] transition-[border-radius] duration-[var(--motion-standard)] ease-[var(--ease)] ${mode === "edit" ? "rounded-[var(--radius-island)]" : "rounded-full"}`}>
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
                <Btn label="Bold" onClick={() => insert("**", "**", "bold")}><LetterGlyph>B</LetterGlyph></Btn>
                <Btn label="Italic" onClick={() => insert("*", "*", "italic")}>
                  {/* A slanted stem between two serifs. A bare slanted I at this size is a slash. */}
                  <Glyph>
                    <svg viewBox="0 0 20 20" className="h-5 w-5" aria-hidden="true">
                      <path d="M7.6 5h4.2M8.2 15h4.2M11.6 5l-3.2 10" {...STROKE} />
                    </svg>
                  </Glyph>
                </Btn>
                <Btn label="Strikethrough" onClick={() => insert("~~", "~~", "text")}>
                  <Glyph><span className="relative text-[13.5px] font-semibold leading-none">S<span aria-hidden="true" className="absolute -left-[2px] -right-[2px] top-1/2 h-px bg-current" /></span></Glyph>
                </Btn>
                <Btn label="Inline code" onClick={() => insert("`", "`", "code")}><CodeGlyph /></Btn>
                <Btn label="Link" onClick={() => insert("[[", "]]")}><LinkGlyph /></Btn>
                <Btn label="Math" onClick={() => insert("$", "$", "x")}><MathGlyph /></Btn>
                <Btn label="Image" onClick={() => insert("![", "](url)", "alt")}><ImageGlyph /></Btn>
              </div>
              <div aria-hidden="true" className="mx-auto h-px w-[92%] bg-line" />
              <div className="grid grid-cols-7 items-center gap-0.5">
                <Btn label="Heading 1" onClick={() => linePrefix("# ")}><LetterGlyph>H1</LetterGlyph></Btn>
                <Btn label="Heading 2" onClick={() => linePrefix("## ")}><LetterGlyph>H2</LetterGlyph></Btn>
                <Btn label="Heading 3" onClick={() => linePrefix("### ")}><LetterGlyph>H3</LetterGlyph></Btn>
                <Btn label="List" onClick={() => linePrefix("- ")}><BulletGlyph /></Btn>
                <Btn label="Numbered list" onClick={() => linePrefix("1. ")}><NumberGlyph /></Btn>
                <Btn label="Task" onClick={() => linePrefix("- [ ] ")}><TaskGlyph /></Btn>
                <Btn label="Quote" onClick={() => linePrefix("> ")}><QuoteGlyph /></Btn>
              </div>
            </div>
          )}
          {share && (
            <div role="dialog" aria-label="Share note" className="mb-1.5 flex flex-col gap-0.5 border-b border-line pb-1.5">
              <button onClick={copyMarkdown} className={MENUITEM}>{copied ? "Copied" : "Copy as Markdown"}</button>
              <button onClick={() => { download(); setShare(false); }} className={MENUITEM}>Export .md</button>
              {canShare && <button onClick={nativeShare} className={MENUITEM}>Share…</button>}
            </div>
          )}
          <div className="flex items-center justify-between gap-[var(--gap-1)]">
            <button onClick={onBack} aria-label="Back to notes" className={NAVBTN}><BackIcon size={20} /></button>
            {/* Undo is beside Back and only exists when there is something to undo, so it can never sit
                there dead. It is a writing action, so it holds a slot on the writing row only: the seven
                slots on the reading row are the reading set, and nine controls in one row is what
                pushed Read off the edge of a 390 screen. */}
            {mode === "edit" && onUndo && <button onClick={onUndo} aria-label="Undo last change" className={NAVBTN}>↶</button>}
            <button onClick={() => setOutline(!outline)} aria-label="Outline" aria-pressed={outline} className={`${NAVBTN} ${outline ? ONSTATE : "text-dim"}`}><OutlineIcon size={18} /></button>
            {/* Share is a reading action; in write mode its slot goes to the writing set, so the row
                stays one row at 390 in both modes. */}
            {mode === "read" && (
              <button onClick={() => { setShare(!share); setMenu(false); }} aria-label="Share note" aria-expanded={share} className={`${NAVBTN} ${share ? ONSTATE : "text-dim"}`}><ShareGlyph /></button>
            )}
            <button onClick={() => setAi(true)} aria-label="AI assist" className="flex h-11 min-w-0 shrink-0 items-center justify-center gap-1.5 rounded-full bg-[rgb(var(--accent)/0.12)] px-[var(--gap-2)] text-sm font-medium text-accent active:opacity-90"><AIMark size={18} animate={false} /><span className="hidden md:inline">AI</span></button>
            <button onClick={() => setMode(mode === "edit" ? "read" : "edit")} className="flex h-11 shrink-0 items-center rounded-full bg-accent px-[var(--gap-3)] text-sm font-semibold text-[rgb(var(--on-accent))] active:opacity-90">{mode === "edit" ? "Read" : "Edit"}</button>
            <div className="relative shrink-0">
              <button onClick={() => { setMenu(!menu); setShare(false); }} aria-label="More actions" aria-expanded={menu} className={`${NAVBTN} ${menu ? ONSTATE : "text-dim"}`}><MoreIcon size={18} /></button>
              {menu && (
                <div className="absolute bottom-[calc(100%+var(--gap-2))] end-0 z-30 w-60 rounded-xl border border-line bg-panel p-2 shadow-[var(--shadow-island)]">
                  {/* Read mode carries note management only. Nothing here inserts Markdown or edits the
                      text: writing belongs to the writing row, and a writing tool hiding in the read
                      menu is still a writing tool in read mode. */}
                  {mode === "edit" && (
                    <>
                      <button onClick={() => { insert("```\n", "\n```", "code"); setMenu(false); }} className={MENUITEM}>Code block</button>
                      <button onClick={() => { insert("\n---\n", ""); setMenu(false); }} className={MENUITEM}>Horizontal rule</button>
                      <button onClick={() => { insert("\n| Column | Column |\n| --- | --- |\n| Cell | Cell |\n", ""); setMenu(false); }} className={MENUITEM}>Table</button>
                      <button onClick={() => { filePick.current?.click(); setMenu(false); }} className={MENUITEM}>Attach file</button>
                      <button onClick={() => { setLinks(!links); setMenu(false); }} className={MENUITEM}>Links and backlinks</button>
                      <button onClick={() => { setHist(!hist); setMenu(false); }} className={MENUITEM}>Version history ({history.length})</button>
                      <div className={MENUDIV} />
                    </>
                  )}
                  <button onClick={() => { copyMarkdown(); setMenu(false); }} className={MENUITEM}>{copied ? "Copied" : "Copy as Markdown"}</button>
                  <button onClick={() => { download(); setMenu(false); }} className={MENUITEM}>Export .md</button>
                  {onDuplicate && <button onClick={() => { onDuplicate(); setMenu(false); }} className={MENUITEM}>Duplicate note</button>}
                  <label className="mt-1 block px-2 py-1 text-xs text-dim">Space</label>
                  <select value={note.folder} onChange={(e) => { onChange({ folder: e.target.value }); setMenu(false); }} className="mb-1 w-full rounded bg-bg p-2 text-sm">
                    <option value="">(root)</option>
                    {folders.map((f) => <option key={f} value={f}>{f}</option>)}
                  </select>
                  <div className={MENUDIV} />
                  <button onClick={() => { if (confirm(`Move "${note.title}" to Trash? You can restore it from the trash.`)) onDelete(); }} className={`${MENUITEM} text-red-400`}>Move to Trash</button>
                </div>
              )}
            </div>
          </div>
          {/* The picker the Attach item in the menu opens. It lives here, outside the row, so the row
              stays seven controls. */}
          <input ref={filePick} type="file" hidden onChange={(e) => { const files = Array.from(e.target.files ?? []); if (files.length) onAttach(files); e.target.value = ""; }} />
        </div>
      </div>
    </div>
  );
}
