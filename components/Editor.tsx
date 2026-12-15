"use client";
import { memo, useEffect, useId, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { SLASH_ITEMS, applyHeading, applySlash, slashAt, slashItems } from "@/lib/slash";
import { Note, backlinks, editableTitle, norm, safeFileName, textDirection, titleInBody, titleInHeader, stripTitleHeading, type TitleSurface } from "@/lib/notes";
import { outboundLinks, unlinkedMentions } from "@/lib/link-panels";
import { headingsIn, type Heading } from "@/lib/headings";
import { linkSuggestions, type LinkSuggestion } from "@/lib/link-suggest";
import { renderChunks, renderMarkdown } from "@/lib/markdown";
import { blocksOf, UNSPLIT } from "@/lib/blocks";
import { isFavourite } from "@/lib/favourites";
import type { Confirm } from "./ConfirmDialog";
import { restep, SPACE, type Split } from "@/lib/block-edit";
import { caretPointFrom } from "@/lib/caret-point";
import { unitAt, unitsOf, unwrapItem, type Unit } from "@/lib/live";
import { headingElement, headingNodeAt, scrollToHeading } from "@/lib/anchors";
import { toggleTaskAt } from "@/lib/tasks";
import { useProgressiveChunks } from "@/lib/progressive";
import { AI_AUTHOR } from "@/lib/ai-write";
import { AIConfig, type AIFeature } from "@/lib/ai";
import { withTags } from "@/lib/auto-tags";
import AssistSheet from "./AssistSheet";
import SelectionActions from "./SelectionActions";
import { replaceSelection } from "@/lib/selection-actions";
import { assistRefusal, seenOf, withAssistText, type AssistSeen } from "@/lib/assist";
import { recordRevision } from "@/lib/revisions";
import { formatDay } from "@/lib/dates";
import { downloadNote } from "@/lib/export-note";
import FindBar from "./FindBar";
import { AIMark, AttachIcon, BackIcon, LinkIcon, MoreIcon, OutlineIcon, StarIcon } from "./icons";
import { BINDINGS, type Binding, resolve } from "@/lib/commands/keymap";
import type { CommandCall } from "@/lib/commands/types";
import { marksAt } from "@/lib/editor/marks";
import { commandCaret } from "@/lib/editor/caret";
import { fieldsOf, readPropertyTypes, readPropertyTypesOnServer, removeField, setField, subscribePropertyTypes, writePropertyType } from "@/lib/properties";
import type { Field, PropertyType } from "@/lib/properties";
import PropertiesPanel, { type PanelTab } from "./PropertiesPanel";
import CodeMirrorSurface, { type SurfaceHandle } from "./CodeMirrorSurface";
import NotePreview from "./NotePreview";

/** What the outline draws when the rows it holds were scanned from other text. One shared empty array, so the
 *  panel does not see a new prop identity on every render. */
const NO_HEADINGS: Heading[] = [];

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
  /** Saves an AI proposal as a new note. The editor's own sheet uses it for a translation or a merged note;
   *  it creates, it never rewrites the note on screen. */
  onCreateNote?: (title: string, content: string) => void;
  /** Turns one AI feature on from the sheet that offers it, so a person who wants to translate a note does
   *  not have to leave the note to find a switch. */
  onEnableAI?: (id: AIFeature) => void;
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
  onAttach: (files: File[], index?: number) => Promise<number | null>;
  /** Writes new bodies for notes other than this one, for a replace across notes. Optional: without it the
   *  find bar does not offer that button, rather than offering it and doing nothing. */
  onReplaceAcross?: (changes: { noteId: string; content: string }[]) => void;
  /** Runs a command through the command layer, for the find bar's replaces. Optional for the same reason
   *  the one above is: without it the bar still works, and it says so by not offering the command path. */
  onRun?: (call: CommandCall) => void;
  /** Takes back the last command. Optional, and passed only while there is something to take back: a button
   *  that is always there and sometimes does nothing is worse than one that appears when it can act. */
  onUndo?: () => void;
  /** The star's call: it flips whether this note is a favourite. Read mode only, because the writing row's
   *  slots are the writing tools plus Undo and the star was asked for on the reading row. */
  onToggleFavourite?: () => void;
  /** The app's own confirmation, so a client that suppresses native dialogs still gets an answer. */
  onConfirm?: Confirm;
  /** Opens the version history panel on mount, for the note menu's "Version history" action. */
  openHistory?: boolean;
  /** The body element itself, for the window key handler: undo is the app's inside this one field and the
   *  browser's in every other, and that is decided by comparing the event target with this. */
  bodyRef?: React.RefObject<HTMLTextAreaElement | null>;
  /** The mode the editor should start in, from the stored settings: live, source or read. */
  mode?: EditMode;
  /** Called when the person picks another mode, so the choice can be stored. */
  onMode?: (mode: EditMode) => void;
};

/** Live: blocks rendered, the caret's block in source. Edit: the whole note in one textarea. Read: the note
 *  rendered, not editable. */
export type EditMode = "live" | "edit" | "read";

/** One block, rendered. Memoised on its own text: typing in one block leaves every other block's text
 *  unchanged, so React skips their render and the work per keystroke is one block's, not the note's. Defined
 *  once, outside Editor, so the type is stable across renders. */
const Rendered = memo(function Rendered({ text, notes, index }: { text: string; notes: Note[]; index: number }) {
  const html = useMemo(() => renderMarkdown(text, notes), [text, notes]);
  return <div data-unit={index} dangerouslySetInnerHTML={{ __html: html }} />;
});

/** One item of a list, rendered inside the `<ul>` the editor already opened. The item arrives wrapped in its
 *  own list element, which is taken off here so the items of one list read as one list. */
const RenderedItem = memo(function RenderedItem({ text, notes, index }: { text: string; notes: Note[]; index: number }) {
  const html = useMemo(() => unwrapItem(renderMarkdown(text, notes)).inner, [text, notes]);
  return <li data-unit={index} dangerouslySetInnerHTML={{ __html: html }} />;
});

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
  // The end of the document counts as a line ending: a note that is nothing but its heading is the shape a
  // person starts with, and its name has to follow the line like any other.
  const m = /^\uFEFF?#[ \t]+(.+?)[ \t]*(?:\r?\n|$)/.exec(content);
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

/** Two pages, one behind the other: an embed is a note inside this note, not a picture of one. */
function EmbedGlyph() {
  return (
    <Glyph>
      <svg viewBox="0 0 20 20" className="h-5 w-5" aria-hidden="true">
        <rect x="3.4" y="3.4" width="9.2" height="9.2" rx="1.8" {...STROKE} />
        <path d="M16.6 7.4v7.2a1.8 1.8 0 0 1-1.8 1.8H7.4" {...STROKE} />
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
function Btn({ children, onClick, label, pressed }: { children: React.ReactNode; onClick: () => void; label: string; pressed?: boolean }) {
  return (
    <button
      aria-label={label}
      aria-pressed={pressed}
      onMouseDown={(e) => e.preventDefault()}
      onClick={onClick}
      className={`flex h-11 w-11 shrink-0 items-center justify-center rounded-md text-sm active:bg-line ${pressed ? "bg-line text-accent" : "text-ink"}`}
    >{children}</button>
  );
}

// One shape for every control in the bar: a 44 touch target, one optical centre, no fixed width so the
// row can be seven across on a 390 screen without clipping the primary button.
const NAVBTN = "flex h-11 w-11 min-w-0 shrink-0 items-center justify-center rounded-full text-dim active:bg-line";
const ONSTATE = "bg-[rgb(var(--sunken))] text-ink";
const MENUITEM = "block w-full rounded px-2 py-2 text-start text-sm active:bg-line";
const MENUDIV = "my-1 h-px bg-line";

export default function Editor({ bindings = BINDINGS, note, notes, folders, history, onRestoreVersion, onApplyEdit, onChange, onRename, onOpenTitle, onCreateNote, onEnableAI, onOpenHeadingTitle, initialMode, pendingHeading, onHeadingDone, onOpen, onDelete, onDuplicate, onBack, cfg, onSetup, onAttach, onToggleFavourite, onConfirm, onReplaceAcross, onRun, onUndo, openHistory, bodyRef, mode: modeProp, onMode }: Props) {
  /** Which surface this editor starts on. `initialMode` says one thing: a heading link asked for this note to
   *  be read, so it opens for reading. Everything else is the stored mode, and live when nothing is stored -
   *  the "edit" App passes for a new note is not a mode choice and does not decide the surface. */
  const [mode, setModeState] = useState<EditMode>(
    initialMode === "read" ? "read" : modeProp ?? "live",
  );
  /** Picking a mode stores it, so the mode a person picked is the mode they come back to. */
  const pickedMode = useRef(false);
  const setMode = (next: EditMode) => {
    pickedMode.current = true;
    setModeState(next);
    // A Heading menu left open over a surface it does not belong to would open itself again on the way back.
    setHeadingMenu(false);
    onMode?.(next);
  };
  // The stored preference is read from the device, so it can arrive after this editor has mounted with the
  // default. It is followed when it does, because otherwise the mode a person chose is ignored on every
  // load. Their own choice in this session wins over it, and a note a heading link opened for reading stays
  // in reading.
  useEffect(() => {
    if (pickedMode.current || initialMode === "read" || !modeProp) return;
    setModeState(modeProp);
  }, [modeProp, initialMode]);
  /** The two surfaces `titleInHeader` and `titleInBody` know about. Live is a writing mode, so it follows the
   *  same rule edit does: when the body's first line is the note's own title, that heading is the title. */
  const surface: TitleSurface = mode === "read" ? "read" : "edit";
  /** Which surface writes the body: the block editor every visitor gets today, or the CodeMirror surface
   *  behind ?editor=codemirror. Resolved after mount (the page is static HTML), so the old editor is what the
   *  first paint draws and the flag can only change what comes after it. Read mode is unaffected either way. */
  /** Where the caret is in the CodeMirror surface, in the note's own offsets. Kept here so the island's
   *  commands (a heading, bold, an insert) act on the caret the person can see, exactly as they do with a
   *  textarea's. */
  const [cmCaret, setCmCaret] = useState<{ start: number; end: number }>({ start: 0, end: 0 });
  /** Whether the surface has ever reported a caret of its own. Until it has, there is no caret to act on, and
   *  a command that assumed 0 wrote at the top of the note (audit T1, T14, T15) - see lib/editor/caret.ts. */
  const cmTouched = useRef(false);
  /** Which marks are on at the caret, so the toolbar can say so. Read from the same rules the decorations use. */
  const cmMarks = marksAt(note.content, cmCaret.start, cmCaret.end);
  /** The surface itself, so the island's Undo and Redo can act on the history that owns the note body. */
  const cmRef = useRef<SurfaceHandle | null>(null);
  /** A caret the app asks the surface for: after an insert, a find that revealed a match, an attach that
   *  landed at the offset it was picked from. `seq` makes two requests for one place distinct. */
  const [cmRequest, setCmRequest] = useState<{ at: number; end: number; seq: number } | null>(null);
  /** Whether the writing surface has been mounted yet.
   *
   *  CodeMirror is the expensive part of opening a note: one blocking task of 600 to 900ms on a phone-sized
   *  viewport with the CPU throttled six times, the same at twenty notes as at four hundred, so it is the
   *  editor and not the notebook. The note's text is painted by the read renderer first and the surface is
   *  mounted two animation frames later - after that paint, not on a guessed timer. Everything else on this
   *  screen, the note's bar and the island included, is rendered at once: deferring the whole editor left him
   *  looking at a note with no controls on it for those frames. */
  const [surfaceReady, setSurfaceReady] = useState(false);
  useEffect(() => {
    let second = 0;
    const first = requestAnimationFrame(() => { second = requestAnimationFrame(() => setSurfaceReady(true)); });
    return () => { cancelAnimationFrame(first); cancelAnimationFrame(second); };
  }, []);
  const cmSeq = useRef(0);
  const cmSelect = (at: number, end: number = at) => setCmRequest({ at, end, seq: ++cmSeq.current });
  const [menu, setMenu] = useState(false);
  /** The Heading control's menu. One control, six levels: the bar has room for a menu but not for three
   *  more buttons on a 390 screen. */
  const [headingMenu, setHeadingMenu] = useState(false);
  const [links, setLinks] = useState(false);
  const [hist, setHist] = useState(openHistory ?? false);
  const [ai, setAi] = useState(false);
  const [sel, setSel] = useState(0);
  /** The caret the last write in the live editor left behind, as a note offset. It is kept apart from `sel`
   *  because a textarea's own select events report the caret of the block that is on screen, and after a
   *  write that block can be one the caret has already left. Only a write sets it, and anything that moves
   *  the source on purpose clears it. */
  const [caretAfterWrite, setCaretAfterWrite] = useState<number | null>(null);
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
  // The note panel: properties and outline, two tabs of one panel. `null` is closed.
  const [panel, setPanel] = useState<PanelTab | null>(null);
  /** Types the person chose, by property name, read from the device store rather than copied into state here:
   *  a plain markdown file has nowhere to keep a type, and Obsidian keeps them per vault for the same reason. */
  const propertyTypes = useSyncExternalStore(subscribePropertyTypes, readPropertyTypes, readPropertyTypesOnServer);
  const rememberType = (key: string, type: PropertyType) => {
    // The store writes the record and tells this component, so there is no second copy to keep in step.
    writePropertyType(key, type);
    // Changing a type changes the shape of the value too, so the note is written with the new type at once.
    const field = fieldsOf(note.content, propertyTypes).find((f) => f.key === key);
    if (field) setContent(setField(note.content, { ...field, type }));
  };
  const [find, setFind] = useState(false);
  const [title, setTitle] = useState(editableTitle(note.title, note.content));
  const ta = useRef<HTMLTextAreaElement>(null);
  const filePick = useRef<HTMLInputElement>(null);
  /** Where the picked file's reference goes. Set when the Image tool opens the picker, cleared for the
   *  menu's Attach item, which has always appended. */
  const attachIndex = useRef<number | null>(null);
  const headingTriggerRef = useRef<HTMLDivElement>(null);
  const headingMenuRef = useRef<HTMLDivElement>(null);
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
            // The first chunk is the one that holds the note's frontmatter, so it is the only one that can
            // carry the stamps the app fills in; the rest are body text and get none.
            .map((c, i) => renderMarkdown(c, notes, { charOffset: removed + chunkStarts[i], tasks: "live", basics: i === 0 ? { created: note.created, updated: note.updated } : undefined }))
            .join("")
        : "",
    [mode, chunks, chunkStarts, removed, shownCount, notes, note.created, note.updated],
  );

  // The split, kept across keystrokes rather than recomputed: `restep` re-lexes only when a boundary can
  // move, so typing inside a paragraph costs no lex at all. `blocksOf` runs once per note and after any edit
  // that a window cannot settle.
  const [splitState, setSplitState] = useState<Split>(() => ({ text: note.content, blocks: blocksOf(note.content) }));
  let split = splitState;
  if (splitState.text !== note.content) {
    // Derived during render, not in an effect: the blocks have to be right for this paint, not the one after
    // it. React re-runs the render with the new state before committing, so this pass and the next agree.
    split = { text: note.content, blocks: restep(splitState, note.content).blocks };
    setSplitState(split);
  }
  const splitUnits = useMemo(() => unitsOf(note.content, split.blocks), [note.content, split]);
  // An empty note has no units and still has to be typeable, so it gets one empty unit: the same textarea
  // source mode would show, in the place the first block will be.
  const units = useMemo<Unit[]>(() => {
    if (!splitUnits.length) return [{ start: 0, end: 0, kind: "paragraph" }];
    // A note of nothing but whitespace is as untypeable as an empty one: its units are blank lines, so the
    // block in source is a space unit, and typing into one splices at its edges while the caret stays put,
    // which puts each character in front of the last. It gets the shape an empty note has, one unit holding
    // the whole note.
    if (splitUnits.every((u) => u.kind === SPACE)) return [{ start: 0, end: note.content.length, kind: "paragraph" }];
    return splitUnits;
  }, [splitUnits, note.content]);
  /** Units in the order they are drawn, with the items of one list kept under one list element: a note of
   *  four hundred bullets is four hundred units and one `<ul>`, not four hundred one-item lists. */
  const groups = useMemo(() => {
    const out: { tag: "ul" | "ol" | null; items: { unit: Unit; index: number }[] }[] = [];
    units.forEach((unit, index) => {
      if (!unit.wrapper) { out.push({ tag: null, items: [{ unit, index }] }); return; }
      const last = out[out.length - 1];
      if (last && last.tag === unit.wrapper && !unit.first) last.items.push({ unit, index });
      else out.push({ tag: unit.wrapper, items: [{ unit, index }] });
    });
    return out;
  }, [units]);
  // Which unit is in source. Null means the note is drawn rendered, with no textarea in it at all.
  // The first unit is in source when a note opens, so the note can be typed into at once instead of waiting
  // for a tap. Blurring it, or tapping another block, moves the source to wherever the caret went.
  const [active, setActive] = useState<number | null>(0);
  // A write can leave the caret outside the block it was typed into: the note is re-split around the new
  // text, and the block at `active` can turn out to be the blank line above what was just typed. A block
  // that does not hold the caret cannot be typed into, because the characters splice at its edge and land in
  // front of each other, so the source follows the caret instead. A caret at a block's own end belongs to
  // that block: that is where typing appends. `unitAt` picks the block for a caret on a boundary, and the
  // last block for one past the end of the note.
  /** The block a caret belongs to when the unit at it holds only line endings. A textarea holding a line
   *  ending is a textarea nothing can be typed into, so a caret in one belongs to the nearest block with text
   *  in it: the one after it, or the one before it when nothing follows. A tap and a keystroke have to agree on
   *  this, or the same line takes two different blocks depending on how the caret got there. */
  const textUnitIndex = (index: number, preferBack = false): number => {
    if (units[index]?.kind !== SPACE) return index;
    const forward = units.findIndex((u, i) => i > index && u.kind !== SPACE);
    const back = units.map((u, i) => (u.kind !== SPACE && i < index ? i : -1)).filter((i) => i >= 0).pop();
    if (preferBack && back !== undefined) return back;
    if (forward >= 0) return forward;
    return back ?? index;
  };
  // A tap on a blank line means the block after it; a caret left there by Enter means the block before it,
  // which is the one the line break was typed into. Same line, two intents, so the direction is asked for.
  const textUnitAt = (offset: number, preferBack = false): number => textUnitIndex(unitAt(units, offset), preferBack);
  /** The note offset a block's textarea covers: its own text, plus the one line ending after it when it is the
   *  last block of the note. Pressing Enter at the end of a note leaves the caret past that line ending, and
   *  the block it belongs to has to reach it or the caret lands in a box of its own. */
  /** The note offset a block's textarea covers: its own text, plus the one line ending that ends it. A
   *  paragraph carries its own terminator whether or not another block follows. Without that, Enter leaves the
   *  caret past the terminator, the block cannot reach it, and the box snaps back to the text before the
   *  newline. One character only: a blank line is still not the block's, so a second Enter is left alone. */
  const sourceEnd = (index: number | null): number => {
    if (index === null) return -1;
    const unit = units[index];
    if (!unit) return -1;
    const next = units[index + 1];
    return next && next.kind === SPACE && next.end > next.start ? unit.end + 1 : unit.end;
  };
  const holdsCaret = (i: number) =>
    caretAfterWrite !== null && units[i] !== undefined && caretAfterWrite >= units[i].start && caretAfterWrite <= sourceEnd(i);
  const caretUnit = caretAfterWrite === null ? -1 : textUnitAt(caretAfterWrite, true);
  // An empty note is always in source: there is nothing to render, and a note with no textarea in it cannot
  // be typed into at all.
  const shownActive = active === null
    ? (note.content.length === 0 ? 0 : null)
    : caretAfterWrite === null || holdsCaret(active) || caretUnit < 0 ? active : caretUnit;
  const activeUnit: Unit | null = shownActive !== null ? units[shownActive] ?? null : null;
  /** A caret a tap owes the block it opened: where in the note it goes, and which block owes it. Applied by the
   *  layout effect below, in the same commit that draws the field, so nothing the person types next can arrive
   *  before it. */
  const tapCaret = useRef<{ index: number; at: number } | null>(null);
  /** Where the block in source stops covering the note: past its own text when it owns the line ending after it. */
  const activeEnd = sourceEnd(shownActive);
  // The caret a tap owes, applied as the field that holds it is committed: synchronously with the click, so a
  // key pressed straight afterwards lands where the person tapped instead of racing the placement.
  useLayoutEffect(() => {
    const owed = tapCaret.current;
    if (!owed || owed.index !== shownActive) return;
    tapCaret.current = null;
    const field = ta.current;
    const unit = units[owed.index];
    if (!field || !unit) return;
    field.focus();
    const local = Math.max(0, Math.min(unit.end - unit.start, owed.at - unit.start));
    field.setSelectionRange(local, local);
    setSel(unit.start + local);
  }, [shownActive, units]);
  const refused = split.blocks.length === 1 && split.blocks[0].kind === UNSPLIT;
  /** The reading container, which is what a heading link scrolls and what a task click edits through. */
  const readRef = useRef<HTMLDivElement>(null);
  /** The floating note panel, measured so a jump in reading can land below it rather than behind it. */
  const panelWrap = useRef<HTMLDivElement>(null);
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
  /** The height to assume for a Read block the browser has not drawn yet.
   *
   *  `content-visibility: auto` (app/globals.css) lets the browser skip a block that is far from the
   *  viewport, and a skipped block has no height until it is drawn, so the scrollbar is drawn from an
   *  estimate. A fixed estimate is wrong for most notes: 5em over-read a note of long paragraphs by 54%
   *  and under-read a note of short sections by 24%, and either way the scrollbar thumb changes size while
   *  the note is read. The blocks at the top of the note are already laid out, so their measured height is
   *  an estimate taken from this note's own type and width, for one layout of content that was being laid
   *  out anyway. */
  useEffect(() => {
    const el = readRef.current;
    if (!el || mode !== "read") return;
    // Two frames: the first lets the browser lay the note out, the second runs after it has drawn the
    // blocks near the top of it, which is when their heights are real.
    let inner = 0;
    const frame = requestAnimationFrame(() => {
      inner = requestAnimationFrame(() => {
        const kids = Array.from(el.children) as HTMLElement[];
        const byTag = new Map<string, { sum: number; n: number }>();
        let total = 0;
        let totalN = 0;
        // The first screenful is read from the top, so it is never skipped: a block that is on screen when
        // the note opens must be its real height, or the note moves under the reader as it is drawn.
        const windowHeight = el.clientHeight;
        const base = el.getBoundingClientRect().top;
        for (const kid of kids) {
          const h = kid.getBoundingClientRect().height;
          if (h <= 0) continue;
          const top = kid.getBoundingClientRect().top - base;
          if (top < windowHeight) kid.style.contentVisibility = "visible";
          total += h;
          totalN += 1;
          const tag = kid.tagName.toLowerCase();
          const slot = byTag.get(tag) ?? { sum: 0, n: 0 };
          slot.sum += h;
          slot.n += 1;
          byTag.set(tag, slot);
        }
        if (!totalN) return;
        el.style.setProperty("--read-block-h", `${Math.min(600, Math.max(24, Math.round(total / totalN)))}px`);
        for (const [tag, slot] of byTag) {
          el.style.setProperty(`--read-h-${tag}`, `${Math.min(600, Math.max(16, Math.round(slot.sum / slot.n)))}px`);
        }
      });
    });
    return () => { cancelAnimationFrame(frame); cancelAnimationFrame(inner); };
  }, [mode, html, shownCount, note.id]);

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
  // Both menus read the note and the caret, and the caret is the same number on either surface: the surface
  // reports its own selection in the note's offsets, so `/` at the start of a line and a `[[` being typed
  // open the same menu they always did. Only the keys differ, and those are routed below.
  const typed = mode !== "read" ? slashAt(note.content, sel) : null;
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
    // In live mode the textarea holds one unit, so a note offset is that offset less the unit's start.
    const base = mode === "live" ? activeUnit?.start ?? 0 : 0;
    // An offset that belongs to another block must not be applied to this one: the browser clamps it to
    // this block's edge, and the caret lands at the end of the wrong line - which is a picture inserted
    // at the end of a line being typed in front of. It waits for the block it was armed for.
    if (mode === "live" && activeUnit && (pending.start < activeUnit.start || pending.start > activeEnd)) return;
    pendingSelection.current = null;
    ta.current.focus();
    ta.current.setSelectionRange(pending.start - base, pending.end - base);
    setSel(pending.start);
  }, [note.content, mode, activeUnit, activeEnd]);

  /** The block on screen is as tall as the text in it.
   *
   *  The row count used to come from the number of line endings, so a paragraph that wrapped to six lines was
   *  still a one-row box: the text scrolled inside it while the rendered block below showed the whole
   *  paragraph, and the line the caret was on could sit outside the box the person was looking at. The height
   *  is measured from the content instead, capped at sixty lines so a very long block scrolls inside the note
   *  rather than pushing the rest of it off the screen. A width change re-wraps the text, so the measurement
   *  is repeated when the column resizes. jsdom reports no layout (scrollHeight is 0), and there the box keeps
   *  its natural height. */
  useLayoutEffect(() => {
    const el = ta.current;
    if (!el || mode !== "live") return;
    const lineHeight = parseFloat(getComputedStyle(el).lineHeight) || 28;
    const cap = Math.round(60 * lineHeight);
    const measure = () => {
      if (!el.scrollHeight) return;
      el.style.height = "auto";
      // The block's own terminator is not a line it draws: the rendered paragraph ends at its last character.
      // The exception is the line the caret is on right after Enter, which has to be inside the box or the caret
      // sits on a line the box does not show.
      const onTail = el.selectionStart === el.value.length;
      const drawn = el.scrollHeight - (!onTail && el.value.endsWith("\n") ? lineHeight : 0);
      const next = Math.min(Math.max(drawn, lineHeight), cap);
      el.style.height = `${next}px`;
      el.style.overflowY = drawn > cap ? "auto" : "hidden";
    };
    measure();
    const host = el.parentElement;
    if (!host || typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(measure);
    observer.observe(host);
    return () => observer.disconnect();
  }, [note.content, mode, shownActive]);

  /** Where the caret belongs once an attach inserted at the caret has landed.
   *
   *  The content has to arrive before the caret moves: setting the selection first clamps it to the old,
   *  shorter text, which is how the caret ended up in front of the picture. `length` is the note's length
   *  once the insert is in, so the caret is never placed against text that has not taken it yet. */
  const [caretAfterAttach, setCaretAfterAttach] = useState<{ target: number; length: number } | null>(null);
  useEffect(() => {
    // The stored note can come back a character or two longer than the insert alone (a note keeps its
    // trailing line ending), so waiting for the lengths to be equal waits forever and the caret never
    // moves: that is the caret left in front of a picture inserted at the end of a line.
    if (!caretAfterAttach || note.content.length < caretAfterAttach.length) return;
    const { target } = caretAfterAttach;
    if (mode === "live") {
      // The textarea holds one block, so the caret is placed in the block that holds the offset. A line
      // ending between two blocks is a unit too, and an offset inside one belongs to the block that ends
      // there: the caret goes to the end of that block, never to a neighbour's edge.
      const index = units.findIndex((u) => target >= u.start && target <= u.end);
      if (index < 0) return;
      const unit = units[index];
      const local = Math.min(Math.max(target - unit.start, 0), unit.end - unit.start);
      const at = unit.start + local;
      if (index === shownActive && ta.current) {
        ta.current.focus();
        ta.current.setSelectionRange(local, local);
        setSel(at);
        setCaretAfterAttach(null);
      } else {
        setActive(index);
      }
      return;
    }
    if (!ta.current) return;
    ta.current.focus();
    ta.current.setSelectionRange(target, target);
    setSel(target);
    setCaretAfterAttach(null);
  }, [caretAfterAttach, note.content, mode, units, shownActive]);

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
  const titleInBodyRef = useRef(titleInBody(surface, note.title, note.content));
  useEffect(() => {
    titleInBodyRef.current = titleInBody(surface, note.title, note.content);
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
    if (caret === undefined) return;
    // Whichever surface is writing gets the caret: the textarea through a ref that the next commit fills, the
    // CodeMirror surface through a request it applies itself.
    cmSelect(caret, caretEnd ?? caret);
  };
  // Copying the note as Markdown lives in the More menu, which is the one place a note's own actions
  // live: a second button for it on the row offered the same two things the menu already had.


  /** The one textarea in live mode: the unit the caret is in, holding exactly that unit's slice of the note.
   *  An edit splices it back and dispatches the same `text.edit` as source mode does, so there is one note,
   *  one command and one undo history. */
  /** The element a block is drawn as, so the block in source is drawn as the same thing and takes its
   *  typography from the same rules: a heading in source is the size and weight of the heading it replaces,
   *  a paragraph the size of a paragraph, and a code block stays monospaced. Before this the source was always
   *  a monospaced 15px field, so the text jumped size and face the moment a block was tapped, and its height
   *  was measured in a line the block never uses. */
  /** The metrics a block in source takes from the kind it is drawn as, mirroring the prose rules. They are
   *  inline styles rather than classes because the stylesheet is not allowed to increase (`metrics:check`
   *  fails on any increase at all), and they are applied to the block's own box rather than by drawing it as
   *  itself: an element that changed with the text would be replaced under the caret and eat the keystroke
   *  that changed it, which is what typing the `#` of a heading did. */
  const blockStyle = (text: string): React.CSSProperties => {
    if (/^```/.test(text)) return { fontFamily: "ui-monospace, Menlo, monospace", fontSize: ".9rem", background: "rgb(var(--pre-bg))", padding: ".8rem", borderRadius: 8, margin: ".7rem 0" };
    if (/^>/.test(text)) return { borderInlineStart: "3px solid rgb(var(--accent))", paddingInlineStart: ".9rem", color: "rgb(var(--quote))", margin: ".7rem 0" };
    const heading = /^(#{1,6})\s/.exec(text);
    if (heading) {
      const level = heading[1].length;
      if (level === 1) return { fontSize: "1.5rem", fontWeight: 700, letterSpacing: "-.02em", margin: "1.4rem 0 .6rem" };
      if (level === 2) return { fontSize: "1.22rem", fontWeight: 650, letterSpacing: "-.012em", margin: "1.2rem 0 .5rem" };
      return { fontSize: "1.05rem", fontWeight: 600, margin: "1rem 0 .4rem" };
    }
    return { margin: ".6rem 0" };
  };
  const liveTextarea = (unit: Unit, index: number) => {
    // The last block owns the single line ending after it, so a caret left there by Enter is still this
    // block's caret: without that, Enter at the end of a paragraph puts the source in the unit that holds only
    // the line ending, a box nothing can be typed into, and the first keystroke re-splits the note and throws
    // that box away under the caret. One line ending only: a blank line is a paragraph break, and a block that
    // another block follows owns nothing after it.
    const end = sourceEnd(index);
    const value = note.content.slice(unit.start, end);
    return (
      <textarea
        key={`a${index}`} data-unit={index}
        ref={(el) => { ta.current = el; if (bodyRef) bodyRef.current = el; }}
        value={value} dir="auto" spellCheck={false}
        // One row until the measurement above sets the height from the content.
        rows={1}
        onChange={(e) => {
          const v = e.target.value;
          // A block emptied by its own keystrokes owns nothing after it: otherwise the terminator it swallowed
          // disappears with the text, and select-all-and-delete leaves one line ending where the note had two.
          const tail = v === "" ? unit.end : end;
          onChange({ content: note.content.slice(0, unit.start) + v + note.content.slice(tail) });
          syncTitleFromHeading(note.content.slice(0, unit.start) + v + note.content.slice(tail));
          const caret = unit.start + e.target.selectionStart;
          setCaretAfterWrite(caret);
          // The write moves the caret, and the block that ends up in source may not be the one it was typed
          // into, so the caret is put back where the write left it once the new block is on screen.
          pendingSelection.current = { start: caret, end: caret };
          setSel(caret);
        }}
        onSelect={(e) => setSel(unit.start + (e.target as HTMLTextAreaElement).selectionStart)}
        onKeyDown={(e) => {
          // Backspace at the start of a block joins it to the block before it, and Delete at its end joins it
          // to the block after: the two keys that cross a block boundary. Without them the key does nothing
          // at all, which reads as a broken editor rather than as a boundary.
          const { selectionStart: from, selectionEnd: to } = e.currentTarget;
          // Ctrl+End and Ctrl+Home mean the end and the start of the NOTE, as they did when the note was one
          // textarea. Without this they mean the end of this block, and a person who presses Ctrl+End and
          // types lands their text in whatever block they last touched.
          if ((e.ctrlKey || e.metaKey) && (e.key === "End" || e.key === "Home")) {
            e.preventDefault();
            // The last block with text in it: the line endings between blocks are units too, and a caret put
            // in one of those is a caret in a place nothing can be typed.
            const withText = units.map((u, i) => (u.kind === SPACE ? -1 : i)).filter((i) => i >= 0);
            const target = e.key === "End" ? withText[withText.length - 1] : withText[0];
            if (target === undefined) return;
            const edge = units[target];
            if (!edge) return;
            const at = e.key === "End" ? edge.end : edge.start;
            setCaretAfterWrite(null);
            setActive(target);
            // The target is often the block already in source, and then setActive changes nothing, so the
            // layout effect that applies a pending selection never runs: the ref stays armed and the next
            // keystroke's render applies the old offset, which lands the caret one character behind what
            // was just typed. Applying it here when there is already a textarea avoids the stale arm.
            if (target === shownActive && ta.current) {
              const local = at - edge.start;
              ta.current.setSelectionRange(local, local);
              setSel(at);
            } else {
              pendingSelection.current = { start: at, end: at };
            }
            return;
          }
          if (e.key === "Backspace" && from === 0 && to === 0 && unit.start > 0) {
            e.preventDefault();
            const at = unit.start - 1;
            onChange({ content: note.content.slice(0, at) + note.content.slice(at + 1) });
            pendingSelection.current = { start: at, end: at };
            return;
          }
          if (e.key === "Delete" && from === value.length && to === value.length && end < note.content.length) {
            e.preventDefault();
            onChange({ content: note.content.slice(0, end) + note.content.slice(end + 1) });
            pendingSelection.current = { start: end, end };
            return;
          }
          onBodyKeyDown(e);
        }}
        onPaste={onBodyPaste} onDrop={onBodyDrop} onDragOver={onBodyDragOver}
        onBlur={() => { setCaretAfterWrite(null); setActive(null); }}
        aria-label="Current block"
        placeholder="Start writing… link notes with [[double brackets]]"
        // The class list is what the field would be without a block around it; the inline style is what makes
        // it the block's own: the box carries the metrics of the kind, and the field takes them from it rather
        // than its own monospace. The utilities stay because the stylesheet is not allowed to increase, and an
        // unused one leaving it changes the compressed size as surely as a new one arriving.
        className="block w-full resize-none bg-transparent font-mono text-[15px] leading-7 outline-none"
        style={{ font: "inherit", color: "inherit" }}
      />
    );
  };
  /** A tap on a rendered unit makes it the active one. On mouse down rather than on click: the active
   *  textarea blurs as soon as the pointer goes down anywhere else, so waiting for the click means acting on
   *  an element that has already been replaced. */
  const onLiveDown = (e: React.MouseEvent) => {
    const el = (e.target as HTMLElement).closest("[data-unit]") as HTMLElement | null;
    if (!el) return;
    let index = Number(el.getAttribute("data-unit"));
    if (!Number.isFinite(index) || index === shownActive) return;
    // The line endings between two blocks are units of their own. A tap on one means the nearest block with
    // text in it, the same block a caret left there by Enter types into.
    index = textUnitIndex(index);
    e.preventDefault();
    activate(index, el, e.clientX, e.clientY);
  };
  const onLiveClick = (e: React.MouseEvent) => {
    const el = (e.target as HTMLElement).closest("[data-wiki]");
    const w = el?.getAttribute("data-wiki");
    if (w) { e.preventDefault(); onOpenTitle(w); }
  };

  /** The keys the open menu owns, for either surface. Returns true when the key was used, so the caller
   *  knows not to let the editor have it too: CodeMirror would turn Enter into a newline and ArrowDown into a
   *  line move while the menu is open, and the textarea would do the same. One function, so the two surfaces
   *  cannot drift into taking different keys.
   *
   *  The `/` menu owns the arrows, Enter, Tab and Escape only while it is open, and only while there is
   *  something to choose: otherwise a note whose line starts with a slash would stop taking new lines. It is
   *  checked first, and it keeps the keys it does not use, because the two menus are never open on the same
   *  caret. */
  const menuKey = (key: string): boolean => {
    if (slash && slashList.length) {
      if (key === "ArrowDown") { setSlashIdx((i) => (i + 1) % slashList.length); return true; }
      if (key === "ArrowUp") { setSlashIdx((i) => (i - 1 + slashList.length) % slashList.length); return true; }
      if (key === "Enter" || key === "Tab") { runSlash(slashList[Math.min(slashIdx, slashList.length - 1)]); return true; }
      if (key === "Escape") { setSlashDismissed(typedKey); return true; }
      return false;
    }
    // The `[[` menu, on the same terms: only while it is open, and only the keys it uses.
    if (!linkOpen) return false;
    if (key === "ArrowDown") { moveLink(1); return true; }
    if (key === "ArrowUp") { moveLink(-1); return true; }
    if (key === "Enter" || key === "Tab") { pick(suggestions[linkCursor]); return true; }
    if (key === "Escape") { setLinkDismissed(linkKey); return true; }
    return false;
  };
  const onBodyKeyDown = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
      if (menuKey(e.key)) e.preventDefault();
  };
  const onBodyPaste = (e: React.ClipboardEvent<HTMLTextAreaElement>) => {
      const files = Array.from(e.clipboardData?.files ?? []);
      if (!files.length) return;
      // A clipboard can carry both: copying from a document or a chat app gives text and an image.
      // Taking the paste over whenever a file was present threw the text away, so the text is
      // inserted here, at the caret, and the files are attached beside it.
      const text = e.clipboardData?.getData("text/plain") ?? "";
      e.preventDefault();
      if (text) insert(text);
      void onAttach(files);
  };
  const onBodyDrop = (e: React.DragEvent<HTMLTextAreaElement>) => {
      const files = Array.from(e.dataTransfer?.files ?? []);
      if (!files.length) return;
      // Without this the browser opens the dropped file and the note is left behind.
      e.preventDefault();
      void onAttach(files);
  };
  const onBodyDragOver = (e: React.DragEvent<HTMLTextAreaElement>) => { if (e.dataTransfer?.types.includes("Files")) e.preventDefault(); };
  const [copied, setCopied] = useState(false);
  const copyMarkdown = async () => {
    try {
      await navigator.clipboard.writeText(note.content);
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    } catch {
      setCopied(false);
    }
  };
  /** The selection in the note's own offsets. In live mode the textarea holds one unit, so its selection is
   *  local to that unit and has to be moved by the unit's start before anything in the note is computed from
   *  it. In source mode the textarea is the note and the offset is already the note's. */
  const caretOf = (el: HTMLTextAreaElement | null): { start: number; end: number } => {
    // The CodeMirror surface is not a textarea, so its caret comes from the surface itself. Everything the
    // island does with a caret (a heading, a wrap, an insert, the slash menu's place) then works the same on
    // either surface.
    if (!el) return commandCaret(cmTouched.current ? cmCaret : null, note.content.length);
    const base = mode === "live" ? activeUnit?.start ?? 0 : 0;
    return { start: base + (el?.selectionStart ?? 0), end: base + (el?.selectionEnd ?? 0) };
  };
  const insert = (left: string, right = "", placeholder = "") => {
    const { start: s, end: e } = caretOf(ta.current);
    const mid = note.content.slice(s, e) || placeholder;
    const next = note.content.slice(0, s) + left + mid + right + note.content.slice(e);
    setContent(next, s + left.length + mid.length);
  };
  const linePrefix = (p: string) => {
    const { start: s } = caretOf(ta.current);
    const ls = note.content.lastIndexOf("\n", s - 1) + 1;
    setContent(note.content.slice(0, ls) + p + note.content.slice(ls), s + p.length);
  };
  /** Opens the attachment picker. `accept` narrows it: the Image tool offers pictures, the Attach item
   *  offers anything.
   *
   *  The Image tool used to insert `![alt](url)` at the caret, which the reader never draws: only
   *  `![](attach:<id>)` resolves, and the id comes from a file that was actually stored. So the button
   *  goes through the same attach path as a drop or the Attach item - the bytes land first, then the
   *  reference is written with its real id - and what it inserts is that one form. */
  const openPicker = (accept = "") => {
    const el = filePick.current;
    if (!el) return;
    el.accept = accept;
    el.click();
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

  /** Adds a related note's link to the end of this note, by the same route an assist edit takes: the note has
   *  to be the one the person was looking at, a version is written first, and the write refuses if the note
   *  moved underneath. It used to call onChange directly, which meant an AI edit with no version kept. */
  const applyLink = async (title: string, seen: AssistSeen) => {
    const refusal = assistRefusal(note, seen);
    if (refusal) return { ok: false as const, reason: refusal };
    try {
      await recordRevision(note);
    } catch {
      return { ok: false as const, reason: "A version of this note could not be saved, so no link was added. Try again in a moment." };
    }
    return onApplyEdit(note.id, seen, (n) => ({ ...n, content: n.content.replace(/\s+$/, "") + `\n\nSee also: [[${title}]]\n` }));
  };

  /** Applies suggested tags into the note's own tags property, by the same route an assist edit takes: the note
   *  has to be the one the person was looking at, a version is written first, and the write refuses if the note
   *  moved underneath. The tags it already has are merged into, never replaced. */
  const applyTags = async (tags: string[], seen: AssistSeen) => {
    const refusal = assistRefusal(note, seen);
    if (refusal) return { ok: false as const, reason: refusal };
    try {
      await recordRevision(note);
    } catch {
      return { ok: false as const, reason: "A version of this note could not be saved, so no tag was added. Try again in a moment." };
    }
    return onApplyEdit(note.id, seen, (n) => ({ ...n, content: withTags(n.content, tags) }));
  };

  /** Applies an AI result over the words that were selected, by the same route an assist edit takes: the note
   *  has to be the one the person was looking at, a version is written first, and the write refuses if the note
   *  moved underneath. The selection is replaced only where it still is; a range that no longer exists is
   *  refused rather than written somewhere else. */
  const applySelection = async (start: number, end: number, text: string) => {
    const refusal = assistRefusal(note, seenOf(note));
    if (refusal) return { ok: false as const, reason: refusal };
    const next = replaceSelection(note.content, start, end, text);
    if (next === null) return { ok: false as const, reason: "That selection is not in the note any more, so nothing was applied." };
    const seen = seenOf(note);
    try {
      await recordRevision(note);
    } catch {
      return { ok: false as const, reason: "A version of this note could not be saved, so nothing was applied. Try again in a moment." };
    }
    return onApplyEdit(note.id, seen, (n) => ({ ...n, content: next }));
  };

  // One export implementation, shared with the note menu in the sidebar.
  const download = () => downloadNote(note);

  // Through the same non-prose mask the link scanner uses: a `#` line inside a fenced code block is code,
  // not a heading, and listing it here was a bug the outline could be jumped to but the note had no such
  // place to go.
  //
  // Scanned when the outline opens and again once the person stops typing, never on every character: the
  // scan walks the whole note through that mask, and paying it per keystroke is what made an open outline
  // cost the note its typing (audit O7).
  /** The outline rows, and the note text they were scanned from. Keeping the text beside the rows is what
   *  lets the effect below stop clearing state when the panel closes: rows that belong to other text are not
   *  drawn, and rows for the same text are still the right rows, so there is nothing to setState about. */
  const [headings, setHeadings] = useState<{ from: string; rows: Heading[] }>({ from: "", rows: [] });
  const scannedFor = useRef<string | null>(null);
  useEffect(() => {
    if (panel !== "outline") { scannedFor.current = null; return; }
    if (scannedFor.current === note.content) return;
    const opening = scannedFor.current === null;
    const t = setTimeout(() => {
      scannedFor.current = note.content;
      const all = headingsIn(note.content);
      // The note's own name is not a section of it. The header above already says it, and reading draws the
      // body without that line, so a row for it pointed at a heading the reader cannot see (audit O4).
      setHeadings({ from: note.content, rows: removed > 0 ? all.slice(1) : all });
    }, opening ? 0 : 180);
    return () => clearTimeout(t);
  }, [panel, note.content, removed]);

  /** Escape closes the note panel from anywhere, not only from inside it: the panel floats over the note,
   *  and a key pressed in the note while it was open used to leave it there (audit O6). Captured at the
   *  window so the panel answers before the note's own Escape does. */
  useEffect(() => {
    if (!panel) return;
    const h = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      e.preventDefault();
      e.stopPropagation();
      setPanel(null);
    };
    window.addEventListener("keydown", h, true);
    return () => window.removeEventListener("keydown", h, true);
  }, [panel]);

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

  /** Puts the caret at a range in the note, whichever mode is showing. In live mode that means opening the
   *  unit the range is in first: the textarea does not exist until that unit is the active one, so setting a
   *  selection before it mounts is a selection on nothing. */
  const reveal = (start: number, end: number = start) => {
    setPanel(null);
    // One surface holds the whole note, so revealing a match is putting the selection in it.
    cmSelect(start, end); return;
    if (mode === "edit") {
      requestAnimationFrame(() => {
        ta.current?.focus();
        ta.current?.setSelectionRange(start, end);
        setSel(start);
        ta.current?.scrollIntoView({ block: "center" });
      });
      return;
    }
    if (mode === "read") setMode("live");
    const index = unitAt(units, start);
    const unit = units[index];
    setCaretAfterWrite(null);
    setActive(index >= 0 ? index : null);
    requestAnimationFrame(() => {
      ta.current?.focus();
      if (unit) ta.current?.setSelectionRange(start - unit.start, end - unit.start);
      setSel(start);
      ta.current?.scrollIntoView({ block: "center" });
    });
  };
  /** An outline row. In a writing surface it puts the caret in the heading, as it always has. In reading it
   *  scrolls to the section and leaves the note in reading: jumping to a place in a note you are reading is
   *  not a reason to start editing it, which is what it used to do (audit O1). */
  const jumpToHeading = (heading: Heading, occurrence: number) => {
    if (mode !== "read") { reveal(heading.offset); return; }
    const root = readRef.current;
    if (!root) return;
    const go = () => {
      const el = headingNodeAt(root, heading.text, heading.level, occurrence);
      if (!el) return false;
      // The panel floats over the top of the note, so the section is put below it instead of under it.
      const clear = panelWrap.current?.offsetHeight ?? 0;
      const top = el.getBoundingClientRect().top - root.getBoundingClientRect().top + root.scrollTop;
      root.scrollTop = Math.max(0, top - clear - 8);
      return true;
    };
    if (go()) return;
    // A long note is drawn in parts and the section may not be drawn yet: ask for the rest, then try again.
    if (chunks.length > shownCount) { showAtLeast(chunks.length); requestAnimationFrame(go); }
  };

  /** Where in a unit's source a pointer landed.
   *
   *  The rendered block is not the source: the renderer drops the markers it consumes (`#` on a heading, the
   *  bullet and its space, `**` around bold, `- [ ]` on a task) and turns a soft line break into a space. So
   *  the pointer is measured in the rendered text first, and that count is walked through the source, skipping
   *  the characters the renderer did not draw. Anything the renderer kept is matched one for one, which keeps
   *  the mapping exact for the plain paragraphs that are most of a note, and right past a marker that used to
   *  send the caret back to the start of the block. */
  const sourceOffsetOf = (source: string, rendered: string, drawn: number, laterLine: boolean): number => {
    const blank = (c: string) => c === " " || c === "\n" || c === "\t";
    let i = 0;
    let j = 0;
    while (i < source.length && j < drawn) {
      const s = source[i];
      const r = rendered[j];
      if (s === r) { i += 1; j += 1; continue; }
      // Whitespace on one side only is the renderer's doing, not the person's: a line break drawn as nothing
      // adds nothing to the rendered text, a soft break drawn as a space adds a space the source spells as a
      // newline, and a list's marker is padded with a space the source keeps before the text. Either side may
      // be the one that has a character here, so whichever it is gives way.
      if (blank(s) && blank(r)) { i += 1; j += 1; continue; }
      if (blank(s)) { i += 1; continue; }
      if (blank(r)) {
        // The rendered text is blank where the source has a marker: `**` around bold draws nothing, so the
        // source has characters to give up before the space the rendered text has here.
        let k = i;
        while (k < source.length && k - i < 4 && !blank(source[k])) k += 1;
        if (k < source.length && blank(source[k])) { i = k; continue; }
        j += 1; continue;
      }
      // Two characters that are neither equal nor blank: this is a marker the renderer consumed (`**`, `~~`),
      // so the source has a character the rendered text does not.
      i += 1;
    }
    // A line break draws nothing, so a pointer on the line below it counts the same as one at the end of the
    // line above. The pointer's own line is what tells them apart, and the source keeps the break either way.
    if (laterLine) while (i < source.length && source[i] === "\n") i += 1;
    return i;
  };
  /** How much of a unit's rendered text sits before the pointer. Null when the browser cannot say, or when it
   *  answers for some other element, and the caller keeps its old approximation. */
  const drawnBefore = (el: HTMLElement, x: number, y: number): { drawn: number; laterLine: boolean } | null => {
    const point = caretPointFrom(document, x, y);
    if (!point || !el.contains(point.node)) return null;
    const pre = document.createRange();
    pre.selectNodeContents(el);
    pre.setEnd(point.node, point.offset);
    const box = el.getBoundingClientRect();
    // The node the pointer landed in, not its element: a paragraph with a line break in it is one element
    // spanning two lines, and only the node says which line the pointer is on.
    const own = document.createRange();
    own.selectNodeContents(point.node);
    const line = own.getBoundingClientRect();
    return { drawn: pre.toString().length, laterLine: line.top > box.top + 4 };
  };
  /** Where in the unit a pointer landed. A pointer the browser answers for inside this block is measured in
   *  the rendered text and walked through the source. One it answers for somewhere else, or not at all, keeps
   *  the older approximation: the text before the pointer, located in the unit's own text. The block's start
   *  is the last resort, and only when the browser cannot say where the pointer is at all. */
  const caretIn = (unit: Unit, el: HTMLElement, x: number, y: number): number => {
    const source = note.content.slice(unit.start, unit.end);
    const point = drawnBefore(el, x, y);
    if (point !== null) return unit.start + sourceOffsetOf(source, el.textContent ?? "", point.drawn, point.laterLine);
    const under = caretPointFrom(document, x, y);
    if (!under) return unit.start;
    const before = (under.node.textContent ?? "").slice(0, under.offset);
    const needle = before.slice(-24);
    if (!needle) return unit.start;
    const at = source.indexOf(needle);
    return at >= 0 ? unit.start + at + needle.length : unit.start;
  };
  const activate = (index: number, el: HTMLElement, x: number, y: number) => {
    const unit = units[index];
    if (!unit) return;
    setCaretAfterWrite(null);
    // The caret is placed when the block's field has been drawn, not on the next frame. A frame later, a key
    // the person pressed in the meantime has already been handled: Backspace at the start of the block it just
    // moved into was pressed before the caret arrived, so it did nothing, and the frame then put the caret
    // back where the tap was. The placement is owed to the render that shows the field, so it is done there.
    tapCaret.current = { index, at: caretIn(unit, el, x, y) };
    setActive(index);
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

  // A menu that stays open over the note after a tap somewhere else is a menu that stole the next tap.
  // Escape and any pointer outside it close it; the button's own pointer is inside, so it still toggles.
  useEffect(() => {
    if (!headingMenu) return;
    const onDown = (e: PointerEvent) => {
      const target = e.target as Node;
      if (headingTriggerRef.current?.contains(target) || headingMenuRef.current?.contains(target)) return;
      setHeadingMenu(false);
    };
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") setHeadingMenu(false); };
    document.addEventListener("pointerdown", onDown);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("pointerdown", onDown);
      document.removeEventListener("keydown", onKey);
    };
  }, [headingMenu]);

  // The two menus draw the same way over either surface, so they are one element each and every branch
  // that can have them open renders the same thing. Before this they were written out beside the textarea,
  // which is why the new surface had no menu at all: there was no second copy to render.
  const slashStrip = slash && slashList.length > 0 ? (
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
  ) : null;
  const linkStrip = linkOpen ? (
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
  ) : null;

  return (
    // The note arriving. This element is keyed on the note id in App, so it mounts again on every note
    // switch and this fade is the switch: 140ms of opacity over a surface that is already laid out, so
    // the text is in its final place from the first frame and nothing a thumb aims at moves.
    <div className="motion-in relative flex h-full flex-col bg-panel">
      {/* The header is the title and the meta line, and nothing else: every control lives on the island at
          the foot of the sheet, which is what made the note screen stop looking like the old one. */}
      <header className="safe-t flex items-center gap-[var(--gap-2)] px-[var(--gap-4)] pb-[var(--gap-2)] pt-[max(var(--gap-5),var(--safe-top))] md:mx-auto md:w-full md:max-w-[var(--measure)] md:px-0">
        <div className="min-w-0 flex-1" dir={textDirection(note.title)}>
          {titleInHeader(surface, note.title, note.content) ? (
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
            {/* A note the assistant wrote says so where the note's own facts live, so it is never mistaken for
                one he wrote, and it stays a note he can edit or delete like any other. */}
            {note.writtenBy === "ai" ? (
              <>
                <span aria-hidden="true">·</span>
                <span data-testid="ai-author">written by the assistant</span>
              </>
            ) : null}
          </div>
        </div>
      </header>

      {ai && (
        <AssistSheet note={note} notes={notes} cfg={cfg} onClose={() => setAi(false)} onSetup={() => { setAi(false); onSetup(); }}
          onInsert={applyAssist}
          onTags={applyTags}
          createNote={(title, content) => onCreateNote?.(title, content)}
          onEnable={(id) => onEnableAI?.(id)}
          onLink={applyLink} />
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

      {panel && (
        // A zero-height slot with the panel floating inside it: the panel is a view of the note, and opening
        // it used to push the note down and take the row the writing starts on (audit O2, O8). It draws over
        // the note instead, the way the app's other floating cards do.
        <div ref={panelWrap} className="relative z-30 h-0 shrink-0">
          <div className="motion-pop absolute inset-x-0 top-0 shadow-[var(--shadow-island)]">
            <PropertiesPanel
              content={note.content}
              basics={{ created: note.created, updated: note.updated, author: note.writtenBy === "ai" ? AI_AUTHOR : undefined }}
              headings={headings.from === note.content ? headings.rows : NO_HEADINGS}
              tab={panel}
              onTab={setPanel}
              onClose={() => setPanel(null)}
              onSetField={(field: Field) => setContent(setField(note.content, field))}
              onRemoveField={(key: string) => setContent(removeField(note.content, key))}
              types={propertyTypes}
              onType={rememberType}
              onJump={jumpToHeading}
              currentOffset={sel}
            />
          </div>
        </div>
      )}

      {find && (
        <FindBar
          onConfirm={onConfirm}
          note={note} notes={notes}
          onSelect={(range) => reveal(range.start, range.end)}
          onReplaceAcross={onReplaceAcross}
          onRun={onRun}
          onClose={() => setFind(false)}
        />
      )}

      {mode === "read" ? (
        <>
        {chunks.length > shownCount && (
          <div className="flex items-center gap-2 border-b border-line bg-panel px-4 py-2 text-xs text-dim">
            <span className="min-w-0 flex-1">This note is long, so it is drawn in parts: {shownCount} of {chunks.length} so far.</span>
            <button onClick={() => showAtLeast(chunks.length)} className="shrink-0 rounded-md bg-line px-2 py-1 text-accent">Draw the rest now</button>
          </div>
        )}
        <div
          ref={readRef}
          className="motion-in prose-md read-blocks min-h-0 flex-1 overflow-auto p-4 pb-[var(--island-clearance)] md:mx-auto md:w-full md:max-w-[var(--measure)] md:px-0" dir="auto"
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
      ) : (
        // One surface for the whole note, in live and edit mode alike: the stored markdown, with headings,
        // bold, italics, inline code, links and wikilinks drawn where they stand. The block editor below is
        // untouched and is still what every visitor without the flag gets.
        <>
        {!surfaceReady ? (
          <NotePreview note={note} notes={notes} />
        ) : (
        <div
          className={`motion-in prose-md min-h-0 flex-1 overflow-auto px-4 pt-4 ${stripOpen ? "" : "pb-[var(--island-clearance)]"} md:mx-auto md:w-full md:max-w-[var(--measure)] md:px-0`}
          dir="auto"
        >
          <CodeMirrorSurface
            ref={cmRef}
            value={note.content}
            caret={cmRequest ?? undefined}
            ariaLabel="Note body"
            onChange={(content) => { onChange({ content }); syncTitleFromHeading(content); }}
            onSelection={(range) => { cmTouched.current = true; setCmCaret(range); setSel(range.start); }}
            onPasteFiles={(files, text) => { if (text) insert(text); void onAttach(files); }}
            onDropFiles={(files) => { void onAttach(files); }}
            onKey={(event) => menuKey(event.key)}
            menu={linkOpen ? { activeDescendant: linkOptionId(linkCursor), controls: linkMenuId } : null}
          />
        </div>
        )}
        {slashStrip}
        {linkStrip}
        {cmCaret.end > cmCaret.start && (
          <SelectionActions
            text={note.content.slice(cmCaret.start, cmCaret.end)}
            cfg={cfg}
            onSetup={onSetup}
            onReplace={(text) => applySelection(cmCaret.start, cmCaret.end, text)}
            onClose={() => setCmCaret({ start: cmCaret.start, end: cmCaret.start })}
          />
        )}
        </>
      )}

      {/* The note's controls, on one island over the sheet: back, links, outline, attach, more, the AI chip
          as a tint rather than a fill, and the one primary action. It reads as one more floating sheet - the
          panel fill, the island shadow and a hairline - and the menu opens upward because the island is at
          the foot of the screen. */}
      <div className="pointer-events-none absolute inset-x-0 bottom-[max(var(--gap-4),env(safe-area-inset-bottom))] z-20 flex justify-center px-[var(--gap-3)]">
        <div ref={islandRef} className={`pointer-events-auto relative flex max-w-full flex-col border border-line bg-panel p-1 shadow-[var(--shadow-island)] transition-[border-radius] duration-[var(--motion-standard)] ease-[var(--ease)] ${mode === "read" ? "w-[var(--island-w)] rounded-full" : "w-fit rounded-[var(--radius-island)]"}`}>
          {/* The writing tools live on the island itself, in the modes where someone is writing. There is
              one bar, not two: anything useful while writing is here, and nothing is left behind in a second
              surface. They wrap rather than scroll, because a horizontal scroller hides tools with no sign
              that anything is hidden. */}
          {mode !== "read" && (
            <div role="toolbar" aria-label="Formatting" className="island-tools mb-1 flex flex-col gap-1 border-b border-line pb-1">
              {/* Two rows of seven, one per group: the text first, the blocks under it, a hairline between
                  them. Seven fits at 390 wide with a 44px touch target and a 4px gap, so the island stays two
                  rows tall and no row is left half empty. */}
              <div className="grid grid-cols-7 items-center gap-1">
                <Btn label="Bold" pressed={cmMarks?.bold} onClick={() => insert("**", "**", "bold")}><LetterGlyph>B</LetterGlyph></Btn>
                <Btn label="Italic" pressed={cmMarks?.italic} onClick={() => insert("*", "*", "italic")}>
                  {/* A slanted stem between two serifs. A bare slanted I at this size is a slash. */}
                  <Glyph>
                    <svg viewBox="0 0 20 20" className="h-5 w-5" aria-hidden="true">
                      <path d="M7.6 5h4.2M8.2 15h4.2M11.6 5l-3.2 10" {...STROKE} />
                    </svg>
                  </Glyph>
                </Btn>
                <Btn label="Strikethrough" pressed={cmMarks?.strike} onClick={() => insert("~~", "~~", "text")}>
                  <Glyph><span className="relative text-[13.5px] font-semibold leading-none">S<span aria-hidden="true" className="absolute -left-[2px] -right-[2px] top-1/2 h-px bg-current" /></span></Glyph>
                </Btn>
                <Btn label="Inline code" pressed={cmMarks?.code} onClick={() => insert("`", "`", "code")}><CodeGlyph /></Btn>
                <Btn label="Link" pressed={cmMarks?.link} onClick={() => insert("[[", "]]")}><LinkGlyph /></Btn>
                <Btn label="Math" onClick={() => insert("$", "$", "x")}><MathGlyph /></Btn>
                <Btn label="Image" onClick={() => { attachIndex.current = caretOf(ta.current).start; openPicker("image/*"); }}><ImageGlyph /></Btn>
              </div>
              <div aria-hidden="true" className="h-px w-full bg-line" />
              <div className="grid grid-cols-7 items-center gap-1">
                {/* One Heading control instead of three buttons. The menu carries all six levels, which the
                    bar could never fit as buttons, and the two slots it frees are the Embed tool and the
                    seventh cell that keeps this row as tall as the row above it. */}
                <div ref={headingTriggerRef} className="flex justify-center">
                  <button
                    aria-label="Heading"
                    aria-haspopup="menu"
                    aria-expanded={headingMenu}
                    aria-pressed={cmMarks ? cmMarks.heading > 0 : undefined}
                    onMouseDown={(e) => e.preventDefault()}
                    onClick={() => setHeadingMenu(!headingMenu)}
                    className={`flex h-11 w-11 shrink-0 items-center justify-center rounded-md text-sm text-ink active:bg-line ${headingMenu ? ONSTATE : ""}`}
                  >
                    <Glyph>
                      <span className="flex items-center gap-0.5">
                        <span className="text-[13.5px] font-semibold leading-none tracking-tight">H</span>
                        <svg viewBox="0 0 10 10" className="h-2.5 w-2.5" aria-hidden="true"><path d="M2 4l3 3 3-3" {...STROKE} /></svg>
                      </span>
                    </Glyph>
                  </button>
                </div>
                <Btn label="List" pressed={cmMarks?.bullet} onClick={() => linePrefix("- ")}><BulletGlyph /></Btn>
                <Btn label="Numbered list" pressed={cmMarks?.ordered} onClick={() => linePrefix("1. ")}><NumberGlyph /></Btn>
                <Btn label="Task" pressed={cmMarks?.task} onClick={() => linePrefix("- [ ] ")}><TaskGlyph /></Btn>
                <Btn label="Quote" pressed={cmMarks?.quote} onClick={() => linePrefix("> ")}><QuoteGlyph /></Btn>
                <Btn label="Embed note" onClick={() => insert("![[", "]]")}><EmbedGlyph /></Btn>
                <span aria-hidden="true" />
              </div>
            </div>
          )}
          {/* The Heading menu, anchored to the island rather than to its own cell: over the cell it would
              cover the first row of tools, and a panel in the flow would make the island taller the moment
              it opened, which moves everything the island's height reserves space for. */}
          {mode !== "read" && headingMenu && (
            <div ref={headingMenuRef} role="menu" aria-label="Heading level" className="absolute bottom-[calc(100%+var(--gap-2))] start-2 z-30 w-44 rounded-xl border border-line bg-panel p-1 shadow-[var(--shadow-island)]">
              {[1, 2, 3, 4, 5, 6].map((level) => (
                <button
                  key={level}
                  role="menuitem"
                  onClick={() => {
                    // The caret is read from the textarea, not from state: the menu is a button away from the
                    // note, and the line the person meant is the one the selection is on.
                    const next = applyHeading(note.content, caretOf(ta.current).start, level);
                    setHeadingMenu(false);
                    setContent(next.text, next.caret);
                  }}
                  className="flex w-full items-center justify-between rounded px-2 py-2 text-start text-sm active:bg-line"
                >
                  <span>Heading {level}</span>
                  <span aria-hidden="true" className="text-xs text-dim">{"#".repeat(level)}</span>
                </button>
              ))}
            </div>
          )}
          <div className="flex items-center justify-between gap-[var(--gap-1)]">
            <button onClick={onBack} aria-label="Back to notes" className={NAVBTN}><BackIcon size={20} /></button>
            {/* The star is this note's own state, so it sits first after Back. Read mode only: the writing
                row carries the writing tools and Undo, and the reading row is where the star was asked for. */}
            {mode === "read" && onToggleFavourite && (
              <button onClick={onToggleFavourite} aria-label={isFavourite(note) ? "Remove from favourites" : "Favourite"} aria-pressed={isFavourite(note)} className={`${NAVBTN} ${isFavourite(note) ? ONSTATE : "text-dim"}`}><StarIcon size={18} filled={isFavourite(note)} /></button>
            )}
            {/* Undo is beside Back and only exists when there is something to undo, so it can never sit
                there dead. It is a writing action, so it holds a slot on the writing row only: the seven
                slots on the reading row are the reading set, and nine controls in one row is what
                pushed Read off the edge of a 390 screen. */}
            {mode !== "read" && (onUndo
              ? <button onClick={() => { if (cmRef.current) cmRef.current.undo(); else onUndo(); }} aria-label="Undo last change" className={NAVBTN}>↶</button>
              : <span aria-hidden="true" className="h-11 w-11 shrink-0" />)}
            <button onClick={() => setPanel(panel ? null : "outline")} aria-label="Outline" aria-pressed={panel !== null} className={`${NAVBTN} ${panel ? ONSTATE : "text-dim"}`}><OutlineIcon size={18} /></button>
            <button onClick={() => setAi(true)} aria-label="AI assist" className="flex h-11 min-w-0 shrink-0 items-center justify-center gap-1.5 rounded-full bg-[rgb(var(--accent)/0.12)] px-[var(--gap-2)] text-sm font-medium text-accent active:opacity-90"><AIMark size={18} animate={false} /><span className="hidden md:inline">AI</span></button>
            {/* The one mode control on the bar: it switches between reading and writing, and its name is
                what it switches to. Source is the third surface and it lives in the more menu, because it is
                the answer to a selection that spans blocks rather than a way to read. */}
            <button onClick={() => setMode(mode === "read" ? "live" : "read")} className="flex h-11 shrink-0 items-center rounded-full bg-accent px-[var(--gap-3)] text-sm font-semibold text-[rgb(var(--on-accent))] active:opacity-90">{mode === "read" ? "Edit" : "Read"}</button>
            <div className="relative shrink-0">
              <button onClick={() => setMenu(!menu)} aria-label="More actions" aria-expanded={menu} className={`${NAVBTN} ${menu ? ONSTATE : "text-dim"}`}><MoreIcon size={18} /></button>
              {menu && (
                <div className="absolute bottom-[calc(100%+var(--gap-2))] end-0 z-30 w-60 rounded-xl border border-line bg-panel p-2 shadow-[var(--shadow-island)]">
                  {/* Read mode carries note management only. Nothing here inserts Markdown or edits the
                      text: writing belongs to the writing row, and a writing tool hiding in the read
                      menu is still a writing tool in read mode. */}
                  {mode !== "read" && (
                    <>
                      <button onClick={() => { insert("```\n", "\n```", "code"); setMenu(false); }} className={MENUITEM}>Code block</button>
                      <button onClick={() => { insert("\n---\n", ""); setMenu(false); }} className={MENUITEM}>Horizontal rule</button>
                      <button onClick={() => { insert("\n| Column | Column |\n| --- | --- |\n| Cell | Cell |\n", ""); setMenu(false); }} className={MENUITEM}>Table</button>
                      <button onClick={() => { attachIndex.current = null; openPicker(); setMenu(false); }} className={MENUITEM}>Attach file</button>
                      <button onClick={() => { setLinks(!links); setMenu(false); }} className={MENUITEM}>Links and backlinks</button>
                      <button onClick={() => { setHist(!hist); setMenu(false); }} className={MENUITEM}>Version history ({history.length})</button>
                      <div className={MENUDIV} />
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
                  <button onClick={async () => {
                    // The menu closes first: a question over an open menu reads as two things at once.
                    setMenu(false);
                    const yes = await (onConfirm ?? (async () => true))({
                      title: "Move to Trash?",
                      message: `“${note.title}” moves to the trash. You can restore it from there.`,
                      confirmLabel: "Move to Trash",
                      destructive: true,
                    });
                    if (yes) onDelete();
                  }} className={`${MENUITEM} text-red-400`}>Move to Trash</button>
                </div>
              )}
            </div>
          </div>
          {/* The picker the Attach item in the menu opens. It lives here, outside the row, so the row
              stays seven controls. */}
          <input ref={filePick} type="file" hidden onChange={async (e) => {
            const files = Array.from(e.target.files ?? []);
            const at = attachIndex.current;
            attachIndex.current = null;
            e.target.value = "";
            if (!files.length) return;
            const inserted = await onAttach(files, at ?? undefined);
            // The picture went in where the caret was, so the caret goes after it and the next thing typed
            // is written after the picture rather than in front of it. An append (drop, paste, the menu's
            // Attach item) leaves the caret where the person left it.
            if (at !== null && typeof inserted === "number") {
              const target = at + inserted;
              // The surface puts the caret after the reference itself, in the same commit the new text lands
              // in: it has no re-rendered textarea to wait for.
              cmSelect(target);
              // The block on screen follows the caret the attach leaves behind, not `active`: leaving it on
              // the offset the caret came from drags the source back to that line, which is a picture
              // inserted at the end of a line being typed in front of. The offset is known here, so the
              // block is named here rather than by an effect once the content lands.
              setCaretAfterWrite(target);
            }
          }} />
        </div>
      </div>
    </div>
  );
}
