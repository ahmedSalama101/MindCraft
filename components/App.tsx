"use client";
import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import dynamic from "next/dynamic";
import Editor from "./Editor";
import GraphWhenReady from "./GraphWhenReady";
import HiddenLinkModal from "./HiddenLinkModal";
import { HIDDEN_OFF_LINE, hiddenCalibration, hiddenLine, hiddenPairs, pairKey, type HiddenPair } from "@/lib/hidden-links";
import { readMeasured, writeMeasured, measuredKey } from "@/lib/hidden-measured";
import { calibrateHidden, CALIBRATION_PAIRS } from "@/lib/hidden-calibrate";
import { embeddingConfigOf } from "@/lib/embedding-providers";
import { readIntake } from "@/lib/intake";
import { featureOn } from "@/lib/ai";
import AIPanel from "./AIPanel";
import BackButton from "./BackButton";
import SemanticSettings from "./SemanticSettings";
import { useSemantic, broadcastSemanticErase } from "./useSemantic";
import { clearSemantic, countSemanticRows } from "@/lib/semantic-store";
import { cascade, type SemanticHit } from "@/lib/semantic";
import { AI_FEATURES, AIConfig, emptyConfig, loadConfig, saveAIFeatures, type AIFeature } from "@/lib/ai";
import { debugFlag } from "@/lib/tap-debug";
import { feelEnd, feelStart } from "@/lib/feel";
import { DOCS, SETTINGS_STORE, SaveState, StoreNotReadable, Workspace, WORKSPACE_KEY, clearDocs, describeStorageError, docKeys, putRecords, readDoc, readRecord, setPurgeInProgress, setStoreUnreadable, storeIsUnreadable, updateDoc } from "@/lib/store";
import { createSerialQueue } from "@/lib/write-queue";
import { clearAllStored, clearLegacyPreferences, migrateLegacyPreferences, migrateLocalStorage } from "@/lib/migrate";
import {
  DEFAULT_SETTINGS,
  SETTINGS_KEY,
  type Settings,
  type SettingsProblem,
  SettingsConflict,
  patchSettings,
  readMirror,
  readAndMigrateSettings,
  resetSettings,
  resolveTheme,
  settingsFromMirror,
  toMirror,
  writeMirror,
  writeSettings,
} from "@/lib/settings"
import { folderColor, resolveFolderHue } from "@/lib/folders";
import SaveBanner, { SaveStatus } from "./SaveStatus";
import { NOTE_CONTENT_LIMIT, NOTE_LIMIT, Note, WELCOME, activeNotes, adoptIncoming, findByTitle, isDeleted, norm, snippet, trashedNotes, uid, uniqueTitle, sanitizeNotes, sanitizeFolders, migrateBrand } from "@/lib/notes";
import { AssistSeen, EditConflict, assistRefusal, editIfUnchanged, withAssistText } from "@/lib/assist";
import { withTags } from "@/lib/auto-tags";
import { linkTargets, renameLinks } from "@/lib/links";
import { duplicateNote } from "@/lib/commands/note-commands";
import { downloadNote } from "@/lib/export-note";
import { LARGE_NOTE_CHARS } from "@/lib/limits";
import { tagCounts, hasTag, noteTags, noteTagsCached } from "@/lib/tags";
import { parseQuery, runSearch, snippetTerm } from "@/lib/search";
import { type Theme, applyAccent, applyTheme, legacyTheme } from "@/lib/theme";
import { accentTokens } from "@/lib/accent";
import AccentPicker from "./AccentPicker";
import Palette, { PaletteAction } from "./Palette";
import { AttachmentTooLarge, allFiles, base64ToBlob, clearFiles, listFiles, loadAllUrls, putFile, remapAttachmentRefs, removeFile, restoreFile } from "@/lib/attachments";
import * as DropdownMenu from "@radix-ui/react-dropdown-menu";
import { AIMark, BookmarksIcon, ExternalIcon, GraphIcon, LinkIcon, MoreIcon, NoteIcon, PlusIcon, SearchIcon, StarIcon } from "@/components/icons";
import { BackupError, buildBackup, parseBackup, revisionsForImport } from "@/lib/backup";
import { BOOKMARKS_FOLDER, favouritedNotes, isBookmark } from "@/lib/favourites";
import { ConfirmDialog, type Confirm, type PendingConfirm } from "./ConfirmDialog";
import { LIST_SORTS, readListSort, readListSortOnServer, sortNotes, subscribeListSort, writeListSort, type ListSort } from "@/lib/list-sort";
import ColourPalette from "./ColourPalette";
import { chosenColour, chosenHue, noteColor, noteHue, withNoteColour } from "@/lib/note-colour";
import { bookmarkNameFrom, firstLink } from "@/lib/bookmark-url";
import { clippedBody } from "@/lib/clip";
import { createSpace, deleteSpace, ensureSpaces, listSpaces, mirrorOnHide, openCurrentSpace, renameSpace, restoreSpace, saveSpaceNotes, adoptCommitted, switchSpace, workspaceKey, type SavedNotes, type Space } from "@/lib/spaces";
import { reconcile } from "@/lib/merge-notes";
import { toggleFavourite } from "@/lib/commands/note-commands";
import { Revision, allRevisions, clearRevisions, importRevisions, readRevisions, recordRevision, revisionToNote } from "@/lib/revisions";
import { confirmEmptyTrash, emptyTrashWithHistory } from "@/lib/trash";
import Trash from "./Trash";
import { NoteRow } from "./NoteRow";
import { VirtualList } from "./VirtualList";
import { useEnter, useMotionReady } from "./motion";
import NoteMenu, { type NoteMenuItem } from "./NoteMenu";

/** The preview line under a row's title: the note's text with headings and fences stripped, cut to 96
 *  characters. Cached per note object. Notes are replaced rather than mutated, so an identity hit is a
 *  fresh answer, and a list of a few thousand rows stops running four regular expressions over every
 *  note each time it is rebuilt. */
const previewCache = new WeakMap<Note, string>();
const previewOf = (n: Note) => {
  const hit = previewCache.get(n);
  if (hit !== undefined) return hit;
  // The frontmatter is the note's properties, not its words: a row that previewed them read
  // "--- year: --- aragraph one", which is neither the note nor a useful summary of it.
  const body = parseFrontmatter(n.content)?.body ?? n.content;
  const text = body
    // A reference to an attached file is not the note's words: an id in a list row is an internal detail
    // leaking into the only line a person reads. It is dropped whole, picture and link alike.
    .replace(/!?\[[^\]\n]*\]\(\s*attach:[^)\s]+\s*\)/g, " ")
    .replace(/attach:[A-Za-z0-9_-]+/g, " ")
    .replace(/^#{1,6}\s.*$/gm, "")
    .replace(/```[\s\S]*?```/g, " ")
    .replace(/[*_`>#[\]]/g, "")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 96);
  previewCache.set(n, text);
  return text;
};
import { NoteResultRow } from "./NoteResultRow";
import type { MenuVia } from "./useRowMenu";
import { createSession } from "@/lib/commands/session";
import { appendCapture, appendToNote, createFolder, createNote, deleteNote, insertText, moveNote, renameNote, replaceAcrossNotes, restoreFromTrash, textEdit, vaultImport } from "@/lib/commands/note-commands";
import { effectiveBindings, labelFor, resolve } from "@/lib/commands/keymap";
import { afterCommand, afterTyping, undoRoute } from "@/lib/editor/undo-routing";
import HotkeySettings from "./HotkeySettings";
import VaultImport from "./VaultImport";
import { folderReader, importVault, zipReader, type ImportProgress, type VaultReader, type VaultResult } from "@/lib/vault-import";
import { stageVault } from "@/lib/vault-stage";
import { testCopyNotice } from "@/lib/build-info";
import { exportWithAttachments } from "@/lib/vault-export";
import { writeZip } from "@/lib/zip";
import RescueSection from "./RescueSection";
import SpaceMenu from "./SpaceMenu";
import BookmarkDialog, { type BookmarkDraft } from "./BookmarkDialog";
import { DAMAGED_LIST, indexIsDamaged } from "@/lib/rescue-view";
import type { CommandCall } from "@/lib/commands/types";
import { parseFrontmatter } from "@/lib/frontmatter";
import { IS_PREVIEW, keepPreviewFresh } from "@/lib/preview-freshness";

/** Direct writers that are not commands: the known bypasses of the command layer.
 *
 *  Everything a person does to a note is meant to be a command, so it lands in the one Undo history and
 *  the queue sees it. These seven places still write `notes` themselves, and each is listed here rather
 *  than left to be discovered, because a writer the counter never sees is a step that cannot be undone and
 *  an edit another tab can lose:
 *
 *  1. The startup load and the first-run seed (`decideStartup` results). There is no history to record
 *     into yet, and nothing to queue: this is the workspace arriving, not a change to it.
 *  2. `patch`'s fallthrough, for a field with no command of its own yet (currently anything that is not
 *     content or folder).
 *  3. `emptyAll`, which writes the surviving rows and then asks the trash to drop the history. A command
 *     cannot express "delete the rows and the versions", and the order there is the point.
 *  4. `restoreVersion`, which replaces a note with one of its own versions. It keeps the version log, which
 *     no command owns.
 *  5. `applyEdit`, the assist path. It must compare-and-set inside one transaction against the revision the
 *     model saw, so it cannot be a command that reads a snapshot first. This one is deliberate and named
 *     here rather than routed through the layer.
 *  6. `attachTo`, which appends the attachment's markdown to the body after the file is stored. The write
 *     is the second half of an action whose first half is not a note change at all.
 *  7. Import (`adoptIncoming`), which adopts notes, folders, files and versions as one act, with ids and
 *     provenance decided in the adoption step.
 *
 *  Fixing 2-7 is the wiring work, not this file's business yet; what this comment guarantees is that the
 *  list is in one place and every item is a known gap rather than a surprise.
 */
type Tab = "notes" | "bookmarks" | "favourites" | "graph" | "ai" | "settings";

/** The folder's colour picker. It lives on the folder's own row rather than in Settings: the dot it
 *  changes is a few pixels away, and a second list of folders in Settings would be a second truth about
 *  what folders exist. Twelve hues, because the interface owns saturation and lightness and the person
 *  owns only the hue - which is what keeps a colour chosen in light mode readable in dark. */

function FolderColorMenu({ folder, hue, onPick }: { folder: string; hue: number | string; onPick: (value: number | string | null) => void }) {
  const [open, setOpen] = useState(false);
  return (
    <div className="relative">
      <button
        aria-label={`Colour for ${folder}`}
        onClick={() => setOpen((o) => !o)}
        className="flex h-[var(--ctl-1)] w-[var(--ctl-1)] items-center justify-center rounded-md text-dim active:bg-line max-md:h-[var(--ctl-3)] max-md:w-[var(--ctl-3)]"
      >
        <MoreIcon size={16} />
      </button>
      {open && (
        <>
          <div className="fixed inset-0 z-20" onClick={() => setOpen(false)} aria-hidden="true" />
          <div className="absolute end-0 top-8 z-30 w-48 rounded-xl border border-line bg-panel p-2 shadow-[var(--shadow-island)]">
            <ColourPalette value={hue} clearLabel="Default from name" onPick={onPick} onDone={() => setOpen(false)} />
          </div>
        </>
      )}
    </div>
  );
}

/** Whether the device itself is dark. Only consulted when the theme mode is `system`, which no control
 *  sets yet: a backup can carry it, and a value that says "follow the phone" must not be read as "dark". */
function devicePrefersDark(): boolean {
  try {
    return window.matchMedia("(prefers-color-scheme: dark)").matches;
  } catch {
    return true;
  }
}

/** The preferences at load, in the order ADR-0012 amendment 1 sets: the old `docs` record, then the
 *  settings store, then the mirror, then the defaults. Whatever comes out is mirrored back, so the next
 *  first paint is the one this load decided. Nothing here can stop the app from opening: a preference is
 *  reported, never fatal. */
async function loadPreferences(): Promise<{ settings: Settings; problems: SettingsProblem[]; note: string | null }> {
  let note: string | null = null;
  let problems: SettingsProblem[] = [];
  try {
    const legacy = await migrateLegacyPreferences();
    if (legacy.status === "migrated") problems = legacy.problems;
    if (legacy.status === "unreadable" || legacy.status === "failed") note = legacy.error;
  } catch (err) {
    note = `The older preferences on this device could not be moved. ${describeStorageError(err)}`;
  }
  let read: { settings: Settings; problems: SettingsProblem[]; found: boolean; persistError?: unknown };
  try {
    read = await readAndMigrateSettings();
  } catch (err) {
    const mirror = readMirror();
    return {
      settings: mirror ? settingsFromMirror(mirror) : { ...DEFAULT_SETTINGS, theme: legacyTheme() },
      problems,
      note: `The saved preferences could not be read, so this session is using the last values the device painted with. ${describeStorageError(err)}`,
    };
  }
  problems = [...problems, ...read.problems];
  if (read.found) {
    if (read.persistError) note = `The preferences were upgraded in memory but the upgrade could not be saved yet, so it will be repeated on the next load. ${describeStorageError(read.persistError)}`;
    return { settings: read.settings, problems, note };
  }
  // No record yet: a device that has never changed a preference starts on the defaults, keeping the theme
  // the older build stored and anything the mirror already knows.
  const mirror = readMirror();
  const seed = mirror ? settingsFromMirror(mirror) : { ...DEFAULT_SETTINGS, theme: legacyTheme() };
  try {
    return { settings: await writeSettings(seed, 0), problems, note };
  } catch (err) {
    return {
      settings: seed,
      problems,
      note: `The preferences could not be saved on this device, so they will not survive a reload until it can write again. ${describeStorageError(err)}`,
    };
  }
}

/** Stable empty list for a derived value that is only built while its tab is on screen. */
const NO_NOTES: Note[] = [];
const base = process.env.NEXT_PUBLIC_BASE_PATH || "";

/** How the list is ordered, as a menu in the list's own header. The name of the current order is the
 *  button, so the list says how it is sorted without being opened. */
function SortMenu({ mode, onPick }: { mode: ListSort; onPick: (mode: ListSort) => void }) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  const label = LIST_SORTS.find((s) => s.mode === mode)?.label ?? "Title";
  // Closing on a press outside is the same rule every other menu in the app follows.
  useEffect(() => {
    if (!open) return;
    const h = (e: PointerEvent) => { if (!ref.current?.contains(e.target as Node)) setOpen(false); };
    document.addEventListener("pointerdown", h);
    return () => document.removeEventListener("pointerdown", h);
  }, [open]);
  return (
    <div ref={ref} className="relative shrink-0">
      <button
        onClick={() => setOpen((o) => !o)}
        aria-haspopup="menu"
        aria-expanded={open}
        aria-label={`Sort notes by ${label}`}
        className="rounded-md px-1.5 py-1 text-[10px] uppercase tracking-[0.09em] text-dim active:bg-line"
      >{label}</button>
      {open && (
        <div role="menu" aria-label="Sort notes" className="absolute end-0 top-full z-30 w-40 rounded-xl border border-line bg-panel p-1 shadow-[var(--shadow-island)]">
          {LIST_SORTS.map((s) => (
            <button
              key={s.mode}
              role="menuitemradio"
              aria-checked={s.mode === mode}
              onClick={() => { setOpen(false); onPick(s.mode); }}
              className={`block w-full rounded px-2 py-2 text-start text-sm ${s.mode === mode ? "bg-line text-ink" : "text-dim"}`}
            >{s.label}</button>
          ))}
        </div>
      )}
    </div>
  );
}

/** One bookmark: the link it holds and the site it points at. Both the Bookmarks pane and the Favourites
 *  pane draw this row, so a bookmark looks the same wherever it is listed. Opening it opens the note; the
 *  arrow opens the link in a new tab. */
function BookmarkRow({ note, onOpen }: { note: Note; onOpen: (id: string) => void }) {
  const url = firstLink(note.content);
  let domain = "";
  try { domain = url ? new URL(url).hostname.replace(/^www\./, "") : ""; } catch { domain = ""; }
  return (
    <div className="flex w-full items-start gap-2.5 rounded-lg px-2 py-2.5 active:bg-line">
      <button onClick={() => onOpen(note.id)} className="flex min-w-0 flex-1 items-start gap-2.5 text-start">
        <LinkIcon size={15} className="mt-0.5 shrink-0 text-dim" />
        <span className="min-w-0 flex-1">
          <span className="block truncate text-sm font-medium" dir="auto">{note.title}</span>
          <span className="block truncate text-xs text-dim">{domain || "no link yet"}</span>
        </span>
      </button>
      {url && (
        <a href={url} target="_blank" rel="noopener noreferrer nofollow" className="mt-0.5 shrink-0 text-dim" aria-label="Open link">
          <ExternalIcon size={14} />
        </a>
      )}
    </div>
  );
}

/** The sidebar's list column. It is a component of its own because its entrance is decided when it
 *  mounts: `useEnter` answers "was this mounted before the app's first paint?", and the pane the app opens
 *  on must not fade while the pane a tab switch brings in must. Keyed on the tab by the caller, so each
 *  tab is a fresh mount. */
function Pane({ children }: { children: React.ReactNode }) {
  const enter = useEnter();
  return <div className={`${enter} flex min-h-0 flex-1 flex-col`}>{children}</div>;
}

/** A temporary instrument, loaded only for a page opened with `?debug=1`: it prints what the phone does with
 *  a touch, because a desktop browser cannot answer that. Delete it with the bug that needed it. */
const TapDebug = dynamic(() => import("./TapDebug"), { ssr: false });
const FeelReadout = dynamic(() => import("./FeelReadout"), { ssr: false });
const subscribeNothing = () => () => {};
const tapDebugInUrl = () => debugFlag(window.location.search);
const tapDebugOnServer = () => false;

export default function App() {
  const [notes, setNotes] = useState<Note[]>([]);
  const [folders, setFolders] = useState<string[]>([]);
  const [ready, setReady] = useState(false);
  const [tab, setTab] = useState<Tab>("notes");
  const [aiSetup, setAiSetup] = useState(false);
  // Motion starts one frame after the app's first paint, never before it: the first screen a person sees
  // is simply there, and everything they open after it moves.
  useMotionReady(ready);

  const [open, setOpen] = useState(false);
  const [activeId, setActiveId] = useState<string | null>(null);
  const [q, setQ] = useState("");
  const [collapsed, setCollapsed] = useState<Set<string>>(new Set());
  const [installEvt, setInstallEvt] = useState<any>(null);
  const [cfg, setCfg] = useState<AIConfig>(emptyConfig());
  const [tagFilter, setTagFilter] = useState<string | null>(null);
  /** The one confirmation on screen, and the promise its answer settles. `ask` is the app's own
   *  window.confirm: a native dialog is silently answered "no" in any client that suppresses them, which
   *  turned the actions behind it into no-ops. */
  const [confirmRequest, setConfirmRequest] = useState<PendingConfirm | null>(null);
  const ask = useCallback<Confirm>((request) => new Promise<boolean>((resolve) => setConfirmRequest({ ...request, resolve })), []);
  const answerConfirm = useCallback((answer: boolean) => {
    const pending = confirmRequest;
    setConfirmRequest(null);
    pending?.resolve(answer);
  }, [confirmRequest]);
  /** The note whose colour is being picked, and where the palette should sit. One palette for the whole
   *  list, anchored to the dot that opened it, so the list does not grow a copy of it per row. */
  const [colourFor, setColourFor] = useState<{ id: string; x: number; y: number } | null>(null);
  const openColour = useCallback((id: string, el: HTMLElement) => {
    const box = el.getBoundingClientRect();
    setColourFor({ id, x: Math.max(8, Math.min(box.left, window.innerWidth - 208)), y: box.bottom + 8 });
  }, []);
  /** How the notes list is ordered. Read through the store rather than a state set in an effect: the page is
   *  static HTML, so the server render and the first client render both say title, and the stored order
   *  arrives with the subscription. */
  const sortBy = useSyncExternalStore(subscribeListSort, readListSort, readListSortOnServer);
  const [palette, setPalette] = useState(false);
  /** Bumped whenever a note is opened, so the list that holds it scrolls it into view even when it is the
   *  note that was already open (see openNote). */
  const [revealToken, setRevealToken] = useState(0);
  // The flag lives in the URL, which only the browser has, so read it through a store instead of state set from
  // an effect: the server render and the first client render both say no.
  const tapDebug = useSyncExternalStore(subscribeNothing, tapDebugInUrl, tapDebugOnServer);
  /** The same flag, readable inside callbacks that must not be re-created when it changes. */
  const feelOn = useRef(tapDebug);
  feelOn.current = tapDebug;
  /** The device's preferences. The record in IndexedDB is the source of truth; `theme` below is the mode
   *  resolved against the device, which is what gets painted. */
  const [prefs, setPrefs] = useState<Settings>(DEFAULT_SETTINGS);
  const [prefsProblems, setPrefsProblems] = useState<SettingsProblem[]>([]);
  /** Something about the preferences that is not a field problem: a record that could not be read, or a
   *  write that failed. Shown in Settings rather than swallowed. */
  const [prefsNote, setPrefsNote] = useState<string | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const [save, setSave] = useState<SaveState>({ state: "idle" });
  const [storageProblem, setStorageProblem] = useState<string | null>(null);
  /** Set when the first read failed. A failed start refuses to write: the store may hold anything, and
   *  writing the seed over it is what turns a storage hiccup into lost notes. */
  const [loadFailed, setLoadFailed] = useState(false);
  /** The space the app is showing, as a name: `spaceId` is the pointer the writers use, and a ref cannot
   *  redraw the switcher. Empty until a space is open, which is what keeps the bar off a failed start. */
  const [spaceName, setSpaceName] = useState("");
  /** What the switcher draws. State, not a read per open: a create, a rename, a delete and a restore all
   *  have to redraw the bar and the menu, and the list is cheap to hold. */
  const [spaceList, setSpaceList] = useState<{ live: Space[]; deleted: Space[] }>({ live: [], deleted: [] });
  /** The Add-a-bookmark dialog, which the + menu, the palette and the empty Bookmarks pane all open. */
  const [bookmarkOpen, setBookmarkOpen] = useState(false);
  /** The row the space menu anchors to, and the fact that it is open. */
  const [spaceMenuAt, setSpaceMenuAt] = useState<HTMLElement | null>(null);
  const refreshSpaces = useCallback(async () => {
    const list = await listSpaces();
    if (list.status === "ok") setSpaceList({ live: list.live, deleted: list.deleted });
  }, []);
  /** Session-only undo history. Each entry holds the notes array from before the operation, so undo
   *  puts the notebook back exactly rather than re-deriving what it should have been. */
  const [toast, setToast] = useState<string | null>(null);
  /** The note menu: which note, and the row it anchors to and returns focus to. */
  const [noteMenu, setNoteMenu] = useState<{ id: string; trigger: HTMLElement; via: MenuVia } | null>(null);
  /** The note whose version history the menu asked to open, consumed once by the editor. */
  const [historyFor, setHistoryFor] = useState<string | null>(null);
  const [trashOpen, setTrashOpen] = useState(false);
  /** The vault import sheet, and the files the last import stored, so its undo can take them with it. */
  const [vaultOpen, setVaultOpen] = useState(false);
  const vaultFiles = useRef<string[]>([]);
  const [revs, setRevs] = useState<{ noteId: string; list: Revision[] }>({ noteId: "", list: [] });
  /** The newest snapshot, so a retry re-sends the latest text and not the text of the failed attempt. */
  const latest = useRef<Workspace | null>(null);
  /** The workspace as the command layer reads it. A ref as well as state, because a command has to see
   *  the workspace as it is at the moment it runs, including a change dispatched earlier in the same tick
   *  that has not rendered yet. */
  const workspace = useRef<Workspace>({ notes: [], folders: [] });
  workspace.current = { notes, folders };
  /** The one object allowed to change notes and folders (ADR-0014). `renameLinks` is lib/links.ts's own
   *  rule, the single parser the editor, the renderer and the backlinks already share, so a rename
   *  rewrites a link the same way the renderer would read it - code blocks and inline code included.
   *  `isLive` is the trash's definition, the one `activeNotes` is built on, so a title is held by live
   *  notes only and a note in the Trash never blocks a name. */
  const session = useMemo(
    () =>
      createSession<Workspace>({
        getState: () => workspace.current,
        commit: (next) => {
          workspace.current = next;
          setNotes(next.notes);
          setFolders(next.folders);
        },
        renameLinks,
        isLive: (n) => !isDeleted(n),
      }),
    []
  );

  useEffect(() => {
    let cancelled = false;
    (async () => {
      // The old local storage move first: it is the only thing that can still put a notebook under the
      // legacy key, and the spaces migration copies that key. A failure here is remembered, not acted on
      // yet: a device whose old notebook could not be moved must not be seeded with starter notes.
      let migrationFailed: string | null = null;
      // What the move could not take out of the old copy, said once the notebook is on screen: the records
      // it left behind are still in the browser's saved notes, and that is worth knowing before anything
      // writes over them.
      let migrationNote: string | null = null;
      try {
        const moved = await migrateLocalStorage();
        if (moved.status === "failed") migrationFailed = moved.error;
        else if (moved.status === "migrated" && moved.keptSource) migrationNote = moved.keptSource;
      } catch (err) {
        migrationFailed = err instanceof Error ? err.message : String(err);
      }
      if (cancelled) return;
      // Then the spaces migration, before the first read: it proves the copy of the legacy notebook and
      // writes the index, so everything after this reads a space rather than the old key.
      const spaces = await ensureSpaces();
      if (cancelled) return;
      const opened = spaces.status === "failed" ? null : await openCurrentSpace();
      if (cancelled) return;
      // The refusal is the honest one, but when the list of notebooks is damaged its sentence carries the
      // validator's own lines ("spaces is not a list"), and that is not something a person can act on. Those
      // lines stay in the rescue section's Details; the banner says what happened. A device that cannot be
      // read at all throws here and keeps the sentence the start already made for it.
      let damagedList = false;
      if (spaces.status === "failed") {
        try { damagedList = await indexIsDamaged(); } catch { damagedList = false; }
      }
      if (cancelled) return;
      const failure =
        spaces.status === "failed"
          ? damagedList ? DAMAGED_LIST : spaces.error
          : opened === null
            ? "The spaces on this device could not be read."
            : opened.status === "failed"
              ? opened.error
              : opened.status === "refused"
                ? opened.reason
                : null;
      if (failure === null && opened !== null && opened.status === "ready") {
        spaceId.current = opened.space.id;
        setSpaceName(opened.space.name);
        void refreshSpaces();
        setNotes(opened.notes);
        setFolders(opened.folders);
        // A space whose record was never written is an empty notebook, not an error. Only a notebook that
        // is not there at all is a first run, and only a first run gets the starter notes: a person who
        // deleted every note in a space must not find them written back.
        const firstRun = (await readDoc<Workspace>(workspaceKey(opened.space.id))) === null;
        if (firstRun && opened.notes.length === 0) {
          if (migrationFailed) {
            setStoreUnreadable(true);
            setLoadFailed(true);
            setStorageProblem(migrationFailed);
          } else {
            const now = Date.now();
            setNotes(WELCOME.map((w, i) => ({ ...w, id: uid(), created: now + i, updated: now + i })));
            setFolders(["Projects"]);
          }
        } else {
          // The load repaired rather than dropped, and the person is told which notes it had to touch:
          // a repair nobody mentions is the same as a silent change to what they saved.
          const r = opened.repairs;
          const fixed = [
            r.beyondLimit ? `${r.beyondLimit} past the ${NOTE_LIMIT}-note limit` : "",
            r.ids ? `${r.ids} with an unusable id` : "",
            r.titles ? `${r.titles} with no title` : "",
            r.duplicates ? `${r.duplicates} sharing an id with another note` : "",
          ].filter(Boolean);
          if (fixed.length) setToast(`Kept every stored note, and repaired ${fixed.join(", ")}`);
          else if (migrationNote) setToast(migrationNote);
          if (spaces.status === "ready" && spaces.recovered.length > 0) {
            setToast(`Found ${spaces.recovered.length} notebook${spaces.recovered.length === 1 ? "" : "s"} this build did not know about, and kept ${spaces.recovered.length === 1 ? "it" : "them"} as ${spaces.recovered.join(", ")}.`);
          }
        }
      } else {
        // The store may hold a whole notebook this run never read, so the writers are told to refuse
        // before anything gets the chance to write the empty workspace over it.
        setStoreUnreadable(true);
        setLoadFailed(true);
        setStorageProblem(failure ?? "The notebook could not be opened.");
      }
      try {
        setCfg(await loadConfig());
      } catch {
        setCfg(emptyConfig());
      }
      if (cancelled) return;
      const loaded = await loadPreferences();
      if (cancelled) return;
      setPrefs(loaded.settings);
      setPrefsProblems(loaded.problems);
      setPrefsNote(loaded.note);
      applyTheme(resolveTheme(loaded.settings.theme, devicePrefersDark()));
      applyAccent(accentTokens(loaded.settings.accentHue, resolveTheme(loaded.settings.theme, devicePrefersDark())));
      writeMirror(toMirror(loaded.settings, devicePrefersDark()));
      loadAllUrls();
      setReady(true);
      navigator.storage?.persist?.();
      // A preview keeps no offline copy and follows the build that is live (lib/preview-freshness.ts): the
      // installed app is the only thing that should ever answer from a cache, because it is the only thing
      // whose staleness nobody can see.
      if (IS_PREVIEW) void keepPreviewFresh(base);
      else if ("serviceWorker" in navigator) navigator.serviceWorker.register(`${base}/sw.js`).catch(() => {});
    })();
    return () => {
      cancelled = true;
    };
  }, [refreshSpaces]);

  // The downgrade mirror is written on idle by the data layer; these are the two ways a page leaves before
  // that idle arrives. Installed once, and removed when the app unmounts.
  useEffect(() => mirrorOnHide(), []);

  useEffect(() => {
    const h = (e: Event) => { e.preventDefault(); setInstallEvt(e); };
    window.addEventListener("beforeinstallprompt", h);
    return () => window.removeEventListener("beforeinstallprompt", h);
  }, []);

  /** Every writer asks this first. A change made on the screen of a failed start would replace notes this
   *  run never read, so it is refused with the reason on screen instead of being attempted. Returns the
   *  sentence it refused with, or null when writing is allowed. */
  const refuseWrite = useCallback(() => {
    if (!storeIsUnreadable()) return null;
    const message = new StoreNotReadable().message;
    setSave({ state: "error", error: message });
    return message;
  }, []);

  /** Writes the snapshot and records what actually happened. Resolves only once IndexedDB has
   *  committed, so "Saved" is never shown for a write that failed. */
  /** Workspace writes made by the app's own state changes go through here, in the order they were asked
   *  for: without one queue, an autosave started before a purge could still be in flight when the purge
   *  writes, land after it, and put back the notes the purge removed.
   *
  /** One order for every write to the workspace document: the autosave, an assist-applied edit and an
   *  import all pass through here, so none of them can overtake another, and the purge's barrier is a
   *  drain of this same queue rather than a write of its own. There is exactly one queue: an earlier
   *  version gave the autosave a queue of its own, so draining the shared one waited for everything
   *  except the write that most needed waiting for. */
  const serial = useMemo(() => createSerialQueue(), []);
  const writeWorkspace = useCallback(
    // The open space's own record. The mirror an older build reads is written by the data layer ten
    // seconds behind this, so a burst of typing writes the notebook once.
    (data: Workspace) => serial(() => (spaceId.current ? saveSpaceNotes(spaceId.current, data) : Promise.reject(new Error("No space is open, so nothing was written.")))),
    [serial],
  );
  /** The pending autosave timer, so a purge can cancel it, and a flag that stops the autosave writing after
   *  a purge has started: a timer armed 250ms before the purge would otherwise fire afterwards and put the
   *  notes straight back. */
  const saveTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const purging = useRef(false);
  /** The space whose notebook is on screen. Every write goes to its record, so it is a ref: the autosave and
   *  the compare-and-set read it at the moment they write, not at the moment they were scheduled. Empty
   *  until the start has opened one, and a write with no space is refused rather than landing on the legacy
   *  key by accident. */
  const spaceId = useRef("");
  /** What this tab does with a committed save. The write merged this tab's notebook into what the device
   *  held, so another tab's notes can have come in and a conflicting edit can have been kept as a second
   *  note. The tab takes those in without replacing what the person has typed since the write began, and
   *  says so when two tabs edited the same note: that is the one case a person has to be told about. */
  const adoptSaved = useCallback((sent: Workspace, saved: SavedNotes) => {
    if (!saved.merged) return;
    setNotes((cur) => reconcile(cur, sent.notes, saved.notes));
    setFolders((cur) => (cur.length === sent.folders.length && cur.every((f, i) => f === sent.folders[i]) ? saved.folders : cur));
    const conflict = saved.conflicts[0];
    if (conflict) {
      const more = saved.conflicts.length > 1 ? ` (and ${saved.conflicts.length - 1} more)` : "";
      setToast(
        conflict.kind === "both-edited"
          ? `"${conflict.title}" was changed in another tab as well. Nothing was written over: both versions are kept, and the one that is not in the note is saved as "${conflict.title} (conflict from another tab)"${more}.`
          : conflict.kind === "deleted-here-edited-elsewhere"
            ? `"${conflict.title}" was changed in another tab after you deleted it, so it was kept${more}.`
            : `"${conflict.title}" was deleted in another tab after you changed it, so your version was kept${more}.`,
      );
    }
  }, []);
  const persist = useCallback(async (data: Workspace) => {
    if (purging.current) return;
    setSave({ state: "saving" });
    try {
      adoptSaved(data, await writeWorkspace(data));
      setSave({ state: "saved", at: Date.now() });
    } catch (err) {
      setSave({ state: "error", error: describeStorageError(err) });
    }
  }, [writeWorkspace, adoptSaved]);

  useEffect(() => {
    // nothing persists until the first read succeeded or the store was confirmed empty
    if (!ready || loadFailed) return;
    const data: Workspace = { notes, folders };
    latest.current = data;
    const t = setTimeout(() => { void persist(data); }, 250);
    saveTimer.current = t;
    return () => { clearTimeout(t); if (saveTimer.current === t) saveTimer.current = null; };
  }, [notes, folders, ready, persist, loadFailed]);

  // A change made just before the app goes to the background still gets one more attempt.
  useEffect(() => {
    const flush = () => { if (document.visibilityState === "hidden" && latest.current) void persist(latest.current); };
    document.addEventListener("visibilitychange", flush);
    return () => document.removeEventListener("visibilitychange", flush);
  }, [persist]);

  useEffect(() => {
    if (save.state !== "saved") return;
    const t = setTimeout(() => setSave((s) => (s.state === "saved" ? { state: "idle" } : s)), 2000);
    return () => clearTimeout(t);
  }, [save]);

  const retrySave = useCallback(() => { void persist(latest.current ?? { notes, folders }); }, [notes, folders, persist]);

  /** Moves the app to another space. `switchSpace` is the data half; this is the surface half, and its order
   *  is not optional (ADR-0024 section 4): the pending edit lands in the space that produced it, the undo
   *  history is dropped because its entries hold ids and bodies from the notebook being left, the open note
   *  closes because it is not in the array that arrives, and only then are the notes and the folders
   *  replaced together. No control calls this yet: the switcher is the next task, and the sequence is here
   *  so that it is the only thing that task has to draw. */
  const switchToSpace = useCallback(async (id: string) => {
    if (!id || id === spaceId.current) return;
    // The note that is about to close, and the space it is in. Both are named if the last keystrokes could
    // not be written, because that is the one case where a switch loses something.
    const openTitle = activeId ? workspace.current.notes.find((n) => n.id === activeId)?.title ?? null : null;
    const leaving = spaceName;
    if (saveTimer.current) { clearTimeout(saveTimer.current); saveTimer.current = null; }
    const pending = latest.current;
    let unsaved = false;
    try {
      if (pending) await writeWorkspace(pending);
      else await serial(async () => {});
    } catch {
      // A switch is a read of another notebook, not a repair of this one. A failed last write is reported
      // by the save state it already set, and refusing the switch would strand the person in a space they
      // asked to leave. It is said out loud below instead, by name.
      unsaved = true;
    }
    const result = await switchSpace(id);
    if (result.status === "refused") { setToast(result.reason); return; }
    if (result.status === "failed") { setStorageProblem(result.error); setToast("That space could not be opened, so this one is still open."); return; }
    spaceId.current = result.space.id;
    setSpaceName(result.space.name);
    session.clearHistory();
    setOpen(false);
    setActiveId(null);
    setNotes(result.notes);
    setFolders(result.folders);
    const r = result.repairs;
    const fixed = [
      r.beyondLimit ? `${r.beyondLimit} past the ${NOTE_LIMIT}-note limit` : "",
      r.ids ? `${r.ids} with an unusable id` : "",
      r.titles ? `${r.titles} with no title` : "",
      r.duplicates ? `${r.duplicates} sharing an id with another note` : "",
    ].filter(Boolean);
    void refreshSpaces();
    if (fixed.length) setToast(`Kept every stored note, and repaired ${fixed.join(", ")}`);
    else if (unsaved && openTitle) setToast(`“${openTitle}” could not be saved before leaving ${leaving}.`);
    else if (openTitle) setToast(`Switched to ${result.space.name}. “${openTitle}” closed.`);
  }, [activeId, refreshSpaces, serial, session, spaceName, writeWorkspace]);

  /** A new space is made, and the person is told where it is. Creating does not switch: a create that also
   *  switched would move them out of what they were writing (lib/spaces.ts, createSpace). */
  const createSpaceNow = useCallback(async () => {
    const name = prompt("New space name", "");
    if (name === null) return;
    const result = await createSpace(name);
    if (result.status === "refused") { setToast(result.reason); return; }
    if (result.status === "failed") { setStorageProblem(result.error); return; }
    await refreshSpaces();
    setToast(`Created “${result.space.name}”. Open it from the space menu.`);
  }, [refreshSpaces]);

  const renameCurrentSpace = useCallback(async () => {
    if (!spaceId.current) return;
    const name = prompt("Space name", spaceName);
    if (name === null) return;
    const result = await renameSpace(spaceId.current, name);
    if (result.status === "refused") { setToast(result.reason); return; }
    if (result.status === "failed") { setStorageProblem(result.error); return; }
    setSpaceName(result.space.name);
    await refreshSpaces();
    setToast(`Renamed to “${result.space.name}”.`);
  }, [refreshSpaces, spaceName]);

  /** Soft delete: the space leaves the list, its record is not touched, and the copy is offered back under
   *  Deleted. The confirmation says what the person loses on this screen (an open note, and keystrokes that
   *  never reached the device) and what they do not (the notes). */
  const deleteCurrentSpace = useCallback(async () => {
    const id = spaceId.current;
    if (!id) return;
    const name = spaceList.live.find((space) => space.id === id)?.name ?? spaceName;
    const openPart = activeId ? " The note you have open will close, and keystrokes not yet saved in it are lost." : "";
    const yes = await ask({
      title: `Delete the space “${name}”?`,
      message: `Its ${notes.length} ${notes.length === 1 ? "note stays" : "notes stay"} on this device, and you can restore ${notes.length === 1 ? "it" : "them"} from this menu.${openPart}`,
      confirmLabel: "Delete space",
      destructive: true,
    });
    if (!yes) return;
    const result = await deleteSpace(id);
    if (result.status === "refused") { setToast(result.reason); return; }
    if (result.status === "failed") { setStorageProblem(result.error); return; }
    // Deleting the open space is the switch sequence with the space the data layer picked, so the note closes
    // and the undo history is dropped exactly as a switch does it.
    if (result.switched && result.currentSpaceId) await switchToSpace(result.currentSpaceId);
    else await refreshSpaces();
    setToast(`Deleted “${name}”. Its notes are still on this device.`);
  }, [activeId, notes.length, refreshSpaces, spaceList.live, spaceName, switchToSpace]);

  const restoreSpaceNow = useCallback(async (id: string) => {
    const result = await restoreSpace(id);
    if (result.status === "refused") { setToast(result.reason); return; }
    if (result.status === "failed") { setStorageProblem(result.error); return; }
    await refreshSpaces();
    setToast(`Restored “${result.space.name}”.`);
  }, [refreshSpaces]);

  const active = notes.find((n) => n.id === activeId) || null;
  /** Everything the person can see. Trashed notes stay in `notes` so their rows and content survive,
   *  but they are out of the tree, search, tags and graph until they are restored. */
  const live = useMemo(() => activeNotes(notes), [notes]);
  const trashed = useMemo(() => trashedNotes(notes), [notes]);
  const undoable = session.undoLabel();
  const allFolders = useMemo(() => Array.from(new Set([...folders, ...live.map((n) => n.folder).filter(Boolean)])).sort(), [folders, live]);

  // Stable across renders on purpose: every row receives it, and a handler that changes identity would
  // make every row's props change and defeat the row memo on every keystroke. It reads the workspace
  // from the ref the session already keeps current, so it never needs `notes` in its dependencies.
  const openNote = useCallback((id: string) => {
    const feelToken = feelOn.current ? feelStart("open note") : null;
    const n = workspace.current.notes.find((x) => x.id === id);
    // The note as it stands becomes a version, so whatever this editing session changes can be undone
    // back to it. Recording is per session, not per keystroke; identical snapshots are not repeated.
    if (n && n.deletedAt === undefined) {
      recordRevision(n).then((list) => setRevs({ noteId: n.id, list })).catch((err) => setStorageProblem(describeStorageError(err)));
    }
    setActiveId(id);
    setOpen(true);
    setTrashOpen(false);
    // Asking for a note is also asking to see where it is. The list scrolls the open note into view, and this
    // counter is what makes that happen when the note is the one already open: opening it from a link or from
    // find-in-list is a request to look at it, not a request to leave the list where it is.
    setRevealToken((t) => t + 1);
    // A history request belongs to the note that asked for it. Opening any other note drops it, so the
    // panel does not open later on a note nobody asked about.
    setHistoryFor((f) => (f === id ? f : null));
    setTab((t) => (t === "graph" || t === "settings" || t === "ai" ? "notes" : t));
    if (feelToken) feelEnd(feelToken);
  }, []);
  const openNoteMenu = useCallback((id: string, trigger: HTMLElement, via: MenuVia) => {
    setNoteMenu({ id, trigger, via });
  }, []);

  /** What the row menu offers for one note. Every state change goes through the command layer, so each is
   *  one history step and undoable; open, copy, export and history change no note state and are not. */
  const menuItems = (n: Note): NoteMenuItem[] => [
    { id: "open", label: "Open", onSelect: () => openNote(n.id) },
    { id: "rename", label: "Rename…", onSelect: () => {
      const t = prompt("Rename note", n.title)?.trim();
      if (t && t !== n.title) rename(n.id, t);
    } },
    { id: "move", label: "Move to folder…", onSelect: () => {
      const f = prompt(`Folder for "${n.title}" (use / for nested, blank for none)`, n.folder);
      if (f === null) return;
      const clean = f.trim().replace(/^\/+|\/+$/g, "");
      if (clean !== n.folder) patch(n.id, { folder: clean });
    } },
    { id: "colour", label: "Colour…", onSelect: () => {
      // The long press is how a thumb reaches this on a phone: the row menu is already there, so the palette
      // opens from it rather than taking the press away from the menu the person also needs.
      const el = noteMenu?.trigger;
      if (el) openColour(n.id, el);
    } },
    { id: "duplicate", label: "Duplicate", onSelect: () => {
      const out = session.run(duplicateNote({ noteId: n.id, id: uid(), at: Date.now() }));
      setToast(out.ok ? `Duplicated "${n.title}"` : out.reason);
    } },
    { id: "copy-link", label: "Copy link", onSelect: () => {
      const write = navigator.clipboard?.writeText(`[[${n.title}]]`);
      if (!write) { setToast("This browser will not let the app copy to the clipboard."); return; }
      write.then(() => setToast("Link copied"), () => setToast("Could not copy the link."));
    } },
    { id: "export", label: "Export as .md", onSelect: () => downloadNote(n) },
    { id: "history", label: "Version history", onSelect: () => { setHistoryFor(n.id); openNote(n.id); } },
    { id: "trash", label: "Move to Trash", danger: true, onSelect: () => remove(n.id) },
  ];

  const create = (title?: string, folder = "", content?: string, options: { open?: boolean; writtenBy?: "ai" } = {}): string | null => {
    // A note that cannot be saved is a note that vanishes on the next reload, so it is not made at all
    // while the start is failed: the person is told, and the editor never opens on it.
    const refused = refuseWrite();
    if (refused) { setToast(refused); return null; }
    const id = uid();
    // The command makes the title unique, seeds the heading from it and reads the clock at the moment it
    // runs, so all three happen in one place and the new note has an undo entry like any other change.
    const out = session.run(createNote({ id, title: title || "Untitled", folder, content, writtenBy: options.writtenBy }));
    // A refused command must not open a note: the id is only a note once the command applied it, and
    // opening it regardless is how a person ends up looking at a note that does not exist.
    if (!out.ok) { setToast(out.reason); return null; }
    // A bookmark is the one create that does not open the editor: the person stays in the list, which is
    // where the new row appears.
    if (options.open !== false) openNote(id);
    return id;
  };

  /** A share into the app, and a launcher shortcut, arrive as a query string (lib/intake.ts). It is acted on
   *  once, after the start has read the notebook: creating a note before that would write over a notebook
   *  this run never saw, and a store that failed to read refuses the write and says so. The parameters leave
   *  the address bar first, so a reload, a bookmark or a back button cannot make the note a second time. */
  const intakeHandled = useRef(false);
  /** The note a share created, held until it is on the device. A save that landed is not proof it carried this
   *  note: any successful write moves the save state, so the id is what the parameters wait for. Until the
   *  saved notebook holds it, the address bar keeps the share and a reload tries again. */
  const intakeNoteId = useRef<string | null>(null);
  useEffect(() => {
    if (!ready || readIntake(window.location.search) === null) return;
    // One tick later, not inside the commit: creating a note sets state, and an effect that sets state
    // synchronously re-renders the app it is still mounting. The guard lives in the callback so a double
    // mount (React's own, in development) still acts exactly once.
    const timer = window.setTimeout(() => {
      if (intakeHandled.current) return;
      const intake = readIntake(window.location.search);
      if (!intake) return;
      intakeHandled.current = true;
      const clear = () => window.history.replaceState(null, "", window.location.pathname + window.location.hash);
      if (intake.kind === "action") {
        clear();
        if (intake.action === "search") setPalette(true);
        else create();
        return;
      }
      // Sharing the same page twice is the same thing said twice, not a second note (issue #122, decided):
      // a note already holding this title and this body is opened instead of making another one. Both are
      // compared, never the title alone - two different notes can share a name, and matching on the name
      // would fold two different notes into one.
      const already = notes.find((n) => n.deletedAt === undefined && n.title === intake.title && n.content === intake.content);
      if (already) {
        openNote(already.id);
        clear();
        setToast("Opened the note this was already saved in.");
        return;
      }
      // The note the person shared into exists the moment this returns, which is the point of intake: the
      // app they came from is gone, and a draft that was never saved would be the one thing worse than none.
      // The parameters leave the address bar only once the note is really there: a refused write - a store
      // that failed to read, a purge in progress - must not also swallow what was shared, and the URL is the
      // only copy of it at that moment. Nothing re-arms the guard on failure: it is a fresh ref on every
      // mount, so a reload tries again by itself.
      const created = create(intake.title, "", intake.content);
      if (created) intakeNoteId.current = created;
    }, 0);
    return () => window.clearTimeout(timer);
  }, [ready, create, notes]);

  /** The shared note has reached the device, so its parameters can go. Until this runs the address bar still
   *  carries them, which is what makes a reload after a failed save try again instead of losing the share. */
  useEffect(() => {
    const id = intakeNoteId.current;
    if (id === null || save.state !== "saved") return;
    // The saved notebook has to hold the note itself. A save state alone is any successful write, and a write
    // that did not carry this note would take the address bar clean while the share was still nowhere.
    if (!notes.some((note) => note.id === id)) return;
    intakeNoteId.current = null;
    window.history.replaceState(null, "", window.location.pathname + window.location.hash);
    setToast("Saved what was shared into a new note.");
  }, [save, notes]);

  /** A bookmark is a note in the Bookmarks folder whose first line is the link and whose body carries the
   *  page (lib/bookmark-note.ts), so adding one is the ordinary create with the link in it. Nothing waits on
   *  the network: the note exists at once as the link, and the page is written into it when the read that
   *  the dialog started answers. The page's title renames the note only while the note still carries the
   *  name this function gave it - a rename the person made is never overwritten - and its text is written
   *  only into a body still holding the link alone, which is what this function left. */
  const addBookmark = (draft: BookmarkDraft) => {
    const title = draft.name || bookmarkNameFrom(draft.url);
    const id = create(title, BOOKMARKS_FOLDER, draft.url, { open: false });
    if (!id) return;
    setBookmarkOpen(false);
    setTab("bookmarks");
    setOpen(false);
    setToast(`Added “${title}”.`);
    // The command makes a title unique, so the baseline is what the note is actually called now.
    const baseline = workspace.current.notes.find((note) => note.id === id)?.title ?? title;
    void draft.page.then(async (page) => {
      // Gone, or in the Trash: a write into it would put a note the person threw away back in front of them.
      const arrived = workspace.current.notes.find((note) => note.id === id);
      if (!arrived || arrived.deletedAt !== undefined) return;
      if (!draft.name && page?.title && arrived.title === baseline) {
        session.run(renameNote({ noteId: id, title: page.title }));
      }
      const current = workspace.current.notes.find((note) => note.id === id);
      // The body is the link alone only until something writes in it, and that something is the person: a
      // body that has moved on is theirs, and the page does not overwrite it.
      if (!current || current.content !== draft.url) return;
      // The pictures are fetched and stored here, so the body is written once, complete: a note that is
      // written text-first and pictures-later would show its pictures arriving one at a time, and a note
      // whose pictures arrived after a person started typing would have to overwrite what they wrote.
      const body = await clippedBody(draft.url, page);
      const still = workspace.current.notes.find((note) => note.id === id);
      if (!still || still.deletedAt !== undefined || still.content !== draft.url) return;
      if (body !== still.content) session.run(textEdit({ noteId: id, content: body }));
    });
  };
  const patch = (id: string, p: Partial<Note>) => {
    // The editor reports one field at a time, so each field goes to the command that owns it and gets an
    // undo entry. Anything else keeps the plain update until it has a command of its own.
    if (p.content !== undefined) {
      // A keystroke in the body: whatever a command wrote before this, the field owns its own undo again.
      programmaticWrite.current = afterTyping(programmaticWrite.current);
      session.run(textEdit({ noteId: id, content: p.content }));
      return;
    }
    if (p.folder !== undefined) { session.run(moveNote({ noteId: id, folder: p.folder })); return; }
    setNotes((ns) => ns.map((n) => (n.id === id ? { ...n, ...p, updated: Date.now() } : n)));
  };
  /** The find bar's replaces run as commands, so they show in the undo history as "Replace"/"Replace all"
   *  and never merge with the keystroke after them. */
  /** True while the note body was last written by a command rather than by typing. Undo inside the body
   *  reads it: a replace leaves the browser with nothing to undo, so the app's history has to step in. It is
   *  about the body and nothing else - `bodyEl` is what tells the key handler which field the body is. */
  const programmaticWrite = useRef(false);
  const bodyEl = useRef<HTMLTextAreaElement | null>(null);
  const runCommand = (call: CommandCall) => {
    const out = session.run(call);
    if (!out.ok) { alert(out.reason); return; }
    programmaticWrite.current = afterCommand(programmaticWrite.current, call.id);
  };
  const replaceAcross = (changes: { noteId: string; content: string }[]) => {
    // One command, not one per note: an In-all-notes replace is one action, so it is one undo entry, and
    // it does not merge with the next keystroke the way a plain text.edit does.
    const out = session.run(replaceAcrossNotes({ changes }));
    if (!out.ok) { setToast(out.reason); return; }
    programmaticWrite.current = afterCommand(programmaticWrite.current, "text.replaceAcross");
  };

  /** A rename goes through the command now that lib/links.ts is on main: the command takes a unique
   *  title among live notes, follows the heading when it was the title, and rewrites every link through
   *  the one parser. Doing it here as well would be a second rule that could drift from that parser. */
  const rename = (id: string, title: string) => {
    const out = session.run(renameNote({ noteId: id, title }));
    if (!out.ok) setToast(out.reason);
  };
  /** Delete moves the note to the trash. The row, its content, its folder and everything derived from
   *  the text stay exactly as they were, so this is reversible from the trash and from Undo. */
  const remove = (id: string) => {
    const n = notes.find((x) => x.id === id);
    if (!n) return;
    // The note as it was at the moment of deletion becomes a version, so a deleted note is not left
    // with only its older history.
    recordRevision(n).catch((err) => setStorageProblem(describeStorageError(err)));
    const out = session.run(deleteNote({ noteId: id }));
    if (!out.ok) { setToast(out.reason); return; }
    setOpen(false);
    setActiveId(null);
    setToast(`Moved "${n.title}" to Trash`);
  };
  /** Undo reverses the last step, whatever it was, on whichever note it touched. The session owns that
   *  history now: deleting a note is one step like a keystroke, and undoing it goes through the trash's
   *  own restore, so a title taken meanwhile still wins and the note comes back under a new one. */
  const undoLast = () => {
    const out = session.undo();
    if (!out.ok) { setToast(out.reason); return; }
    setToast(`Undid ${out.label}`);
  };
  const restoreNote = (id: string) => {
    const before = notes.find((n) => n.id === id)?.title;
    const out = session.run(restoreFromTrash({ noteId: id }));
    if (!out.ok) { setToast(out.reason); return; }
    // Read what the restore actually produced instead of predicting it: a note comes back under a new
    // name when a live note took its title, and that is the trash's rule, not a second one here.
    const back = workspace.current.notes.find((n) => n.id === id)?.title;
    setToast(back && before && back !== before ? `Note restored as "${back}" because another note has that title` : "Note restored");
  };
  /** The only path that removes rows in bulk, and it asks twice. */
  const emptyAll = async () => {
    const confirmed = await confirmEmptyTrash(trashed.length, (question) =>
      ask({ title: "Empty the trash?", message: question, confirmLabel: "Empty trash", destructive: true }),
    );
    if (!confirmed) return;
    // the rows reach disk before any history is touched, and the toast reports what committed
    const outcome = await emptyTrashWithHistory(
      notes,
      async (remaining) => {
        await writeWorkspace({ notes: remaining, folders });
        setNotes(remaining);
        setSave({ state: "saved", at: Date.now() });
      },
      clearRevisions,
    );
    if (!outcome.ok) {
      setStorageProblem(describeStorageError(outcome.error));
      setToast("Nothing was deleted: the trash could not be saved. Try again.");
      return;
    }
    if (outcome.historyFailures) {
      setToast(`Trash emptied, but ${outcome.historyFailures} ${outcome.historyFailures === 1 ? "note's" : "notes'"} version history could not be deleted`);
      return;
    }
    setToast("Trash emptied");
  };
  const restoreVersion = async (at: number) => {
    const refused = refuseWrite();
    if (refused) { setToast(refused); return; }
    const cur = notes.find((n) => n.id === activeId);
    if (!cur || revs.noteId !== cur.id) return;
    const rev = revs.list.find((r) => r.at === at);
    if (!rev) return;
    // The state being replaced is itself a version, so restoring is not a one-way door. That is only true
    // if the version is actually written: replacing the note when the snapshot failed destroys the only
    // copy of what is on screen, and a toast saying "Version restored" hides it.
    try {
      const list = await recordRevision(cur);
      setRevs({ noteId: cur.id, list });
    } catch (err) {
      setStorageProblem(describeStorageError(err));
      setToast("Nothing was restored: the current version could not be saved first, so the note was left as it is.");
      return;
    }
    setNotes((ns) => ns.map((n) => (n.id === cur.id ? revisionToNote(n, rev) : n)));
    setToast("Version restored");
  };
  /** Writes an edit only if the stored note is still the revision the caller saw. The comparison and the
   *  write happen inside one transaction, so a change that lands while a version is being written is
   *  refused here instead of being overwritten. */
  // Bypass 5 of 7, named at the top of this file: an assist-applied edit writes through the store's own
  // compare-and-set, so it never enters the session history. A later undo of an earlier step on this note
  // is therefore refused rather than silently reverting past it.
  /** Turning one AI feature on where it is offered, instead of sending the person to the settings screen to
   *  find a switch. It writes the same record the switch writes, so the two cannot disagree, and it says what
   *  it did. Turning a feature on sends nothing: the first request is still the one they ask for. */
  const enableFeature = useCallback(async (id: AIFeature) => {
    const features = { ...cfg.features, [id]: true };
    try {
      await saveAIFeatures(features);
      setCfg({ ...cfg, features });
      setToast(`${AI_FEATURES[id]} is on. Nothing is sent until you use it.`);
    } catch (err) {
      setToast(describeStorageError(err));
    }
  }, [cfg, setCfg]);

  const applyEdit = useCallback(async (id: string, seen: AssistSeen, change: (n: Note) => Note) => {
    const refused = refuseWrite();
    if (refused) return { ok: false as const, reason: refused };
    try {
      // Through the queue: this is a compare-and-set, and it must not land between an autosave and the
      // purge, or after a purge it started before.
      const next = await serial(() =>
        updateDoc<Workspace & { rev?: number }>(workspaceKey(spaceId.current), (cur) => ({
          ...editIfUnchanged(cur ?? { notes, folders }, id, seen, change),
          // The revision moves with every write to the record. Without it a tab holding the old number
          // would take the next save for an uncontested one and write over this edit.
          rev: (typeof cur?.rev === "number" ? cur.rev : 0) + 1,
        })),
      );
      // This tab takes the whole committed record in below, so that record is what it now knows.
      adoptCommitted(spaceId.current, { notes: next.notes, folders: next.folders }, next.rev);
      setNotes(next.notes);
      setSave({ state: "saved", at: Date.now() });
      return { ok: true as const };
    } catch (err) {
      if (err instanceof EditConflict) return { ok: false as const, reason: err.message };
      setStorageProblem(describeStorageError(err));
      return { ok: false as const, reason: "The change could not be saved, so nothing was applied." };
    }
  }, [notes, folders, refuseWrite, serial]);

  const openTitle = (t: string) => { const f = findByTitle(live, t); f ? openNote(f.id) : create(t); };
  /** The note a heading link opened, so it mounts on its reading surface and the jump has something to land
   *  on. It is one note, not a mode for the session: any other note still opens the way it always did. */
  /** The note a heading link asked to open on its reading surface. Stored as the id, and compared with the
   *  open note below: the request is spent the moment another note is open, so a stale value is never read
   *  and no effect has to clear it. */
  const [openReadId, setOpenReadId] = useState<string | null>(null);
  const [pendingHeading, setPendingHeading] = useState<{ title: string; heading: string } | null>(null);
  const openTitleInRead = (t: string, heading: string) => {
    const f = findByTitle(live, t);
    if (!f) { create(t); return; }
    setPendingHeading({ title: f.title, heading });
    setOpenReadId(f.id);
    openNote(f.id);
  };
  const newFolder = () => {
    const name = prompt("Folder name (use / for nested, e.g. Work/Ideas)")?.trim().replace(/^\/+|\/+$/g, "");
    if (name && !folders.includes(name)) session.run(createFolder({ name }));
  };

  const results = useMemo(() => runSearch(live, q), [q, live]);
  const semantic = useSemantic(ready && !loadFailed ? spaceId.current : "", live, tab === "ai", cfg, featureOn(cfg, "hidden"));
  // The links meaning implies. Nothing is computed and no vector is read until the switch is on, and a space
  // whose index was never calibrated for its own model draws nothing rather than borrowing a threshold.
  const hiddenOn = featureOn(cfg, "hidden");
  // Thresholds measured on this device, by this person, for the models they actually use.
  const [measured, setMeasured] = useState<Record<string, number>>(() => readMeasured());
  const [calibrating, setCalibrating] = useState<null | { state: "running" | "done" | "failed"; note?: string }>(null);
  const hidden = useMemo(() => {
    if (!hiddenOn) return { pairs: [] as HiddenPair[], reason: "", calibratable: false };
    const snapshot = semantic.snapshot;
    const meta = snapshot?.meta ?? null;
    const calibration = hiddenCalibration(meta, measured);
    if (!calibration.ok) return { pairs: [] as HiddenPair[], reason: calibration.reason, calibratable: !!meta && !!embeddingConfigOf(cfg) };
    if (!snapshot) return { pairs: [] as HiddenPair[], reason: "The index is still loading.", calibratable: false };
    return { pairs: hiddenPairs(snapshot, live, { min: calibration.min, measured }), reason: "", calibratable: false };
  }, [hiddenOn, semantic.snapshot, live, measured, cfg]);
  /** Measures the line for the model this space was indexed with, on the person's own key, once. */
  const runCalibration = async () => {
    const snapshot = semantic.snapshot;
    const meta = snapshot?.meta;
    const config = embeddingConfigOf(cfg);
    if (!meta || !config) return;
    const ctl = new AbortController();
    setCalibrating({ state: "running" });
    try {
      const result = await calibrateHidden(config, ctl.signal);
      if (!result) { setCalibrating({ state: "failed", note: "The provider returned nothing to measure." }); return; }
      setMeasured(writeMeasured(measuredKey(meta.provider, meta.model), result.min));
      setCalibrating({ state: "done", note: result.overlap > 0
        ? `Measured at ${result.min}, but ${result.overlap} pair(s) landed on the wrong side of the line, so these links are weaker than they look.`
        : `Measured at ${result.min} for ${meta.model}.` });
    } catch (e) {
      setCalibrating({ state: "failed", note: e instanceof Error ? e.message : "The measurement could not finish." });
    }
  };
  const [hiddenOpen, setHiddenOpen] = useState<HiddenPair | null>(null);
  const semanticQuery = useRef<AbortController | null>(null);
  const [semanticResults, setSemanticResults] = useState<{ query: string; approval: string | undefined; hits: SemanticHit[]; status: string } | null>(null);
  useEffect(() => () => { semanticQuery.current?.abort(); }, [semantic.lookup]);
  const searchByMeaning = async (text: string) => {
    if (!semantic.lookup || !text.trim() || text.length > 1000 || results.length >= 3) return;
    const parsed = parseQuery(text);
    // Exact, tag and folder filters are deliberate constraints, not something to reinterpret remotely.
    if (!parsed.words.length || parsed.exact.length || parsed.tags.length || parsed.paths.length || /(?:^|\s)(?:tag|path):/i.test(text)) return;
    semanticQuery.current?.abort();
    const ctl = new AbortController();
    semanticQuery.current = ctl;
    setSemanticResults({ query: text, approval: semantic.meta?.approval, hits: [], status: "Searching by meaning…" });
    try {
      const hits = await semantic.lookup(text, results.map((note) => ({ note })), 20, ctl.signal);
      if (!ctl.signal.aborted) setSemanticResults({ query: text, approval: semantic.meta?.approval, hits, status: hits.length ? "Includes matches by meaning" : "No extra matches by meaning." });
    } catch {
      if (!ctl.signal.aborted) setSemanticResults({ query: text, approval: semantic.meta?.approval, hits: [], status: "Couldn't search by meaning. Word matches are still shown." });
    }
  };
  const submitted = semantic.lookup && semanticResults?.query === q && semanticResults.approval === semantic.meta?.approval ? semanticResults : null;
  const displayResults = submitted?.hits.length
    ? cascade(results.map((note) => ({ note })), submitted.hits.filter(({ note }) => live.includes(note)), Number.POSITIVE_INFINITY)
    : results;
  const tags = useMemo(() => tagCounts(live), [live]);
  /** Each note's tags as one string, for the rows. A map of strings rather than lists so a row's props stay
   *  identical between keystrokes and the memoised row is skipped. */
  const tagsByNote = useMemo(() => {
    const m = new Map<string, string>();
    for (const n of live) {
      // The same reading the chips and the filter use, so a row cannot disagree with the tag it was
      // filtered by: the note's own frontmatter tags count, not only the ones written inline.
      const t = noteTagsCached(n);
      if (t.length) m.set(n.id, t.join(", "));
    }
    return m;
  }, [live]);
  // A tag filter belongs to the notebook, not to one list, and it must not put a bookmark back in the notes
  // list: the unfiltered tree leaves bookmark notes out, so the filtered one has to as well.
  const tagged = useMemo(() => (tagFilter ? live.filter((n) => !isBookmark(n) && hasTag(n, tagFilter)) : []), [live, tagFilter]);

  const [gq, setGq] = useState("");
  const [gFolder, setGFolder] = useState("");
  const [gTag, setGTag] = useState("");
  const [orphans, setOrphans] = useState(false);
  /** How many links out from the open note the graph shows. 0 is the whole notebook. */
  const [gDepth, setGDepth] = useState(0);
  /** Whether the graph's own settings are showing. Closed by default: the picture is the screen. */
  const [gSettings, setGSettings] = useState(false);

  /** Only the graph tab draws this, and building it scans every note's content, so it is computed only
   *  while the graph is on screen: typing happens on the notes tab, where this now costs nothing. It
   *  still recomputes on every input that can change the graph, because `tab` is a dependency: leaving
   *  the tab and coming back is a recompute, never a stale list. The empty value is a module constant
   *  so the gated result has a stable identity. */
  /** The layout numbers the graph sliders set. Memoised on the three values, not on the whole record: a
   *  change to any other preference must not rebuild the graph. */
  const graphOptions = useMemo(
    () => ({
      repulsion: prefs.graph.forces.repel,
      springLength: prefs.graph.forces.link,
      centrePull: prefs.graph.forces.centre,
      solver: prefs.graph.solver,
    }),
    [prefs.graph.forces.repel, prefs.graph.forces.link, prefs.graph.forces.centre, prefs.graph.solver],
  );

  const graphNotes = useMemo(() => {
    if (tab !== "graph") return NO_NOTES;
    const linked = new Set<string>();
    for (const n of live) for (const l of linkTargets(n.content)) { const t = findByTitle(live, l); if (t) { linked.add(n.id); linked.add(t.id); } }
    return live.filter((n) => {
      if (gq && !norm(n.title).includes(norm(gq))) return false;
      if (gFolder && !(n.folder === gFolder || n.folder.startsWith(gFolder + "/"))) return false;
      if (gTag && !hasTag(n, gTag)) return false;
      if (orphans && linked.has(n.id)) return false;
      return true;
    });
  }, [tab, live, gq, gFolder, gTag, orphans]);

  /** The shortcut table in force: the defaults with this device's own choices applied. */
  const bindings = useMemo(() => effectiveBindings(prefs.hotkeys), [prefs.hotkeys]);

  /** The mode resolved against the device, which is what the CSS class is set from. */
  const theme: Theme = resolveTheme(prefs.theme, devicePrefersDark());

  /** Paints and mirrors first, then writes the record. A preference that waits for a transaction before it
   *  is painted is a lag the person sees; a write that fails is reported, and the mirror keeps this session
   *  looking right until a write lands. ADR-0012 amendment 1 says the same thing in one line. */
  /** A folder's colour, set from the folder's own row. Painted first and written after, like the theme:
   *  the dot, the tab and (later) every node in the graph change on the same frame, because they all read
   *  the one resolver. `null` removes the override and the name gives the colour again. */
  const setFolderHue = async (folder: string, hue: number | string | null) => {
    const next = { ...prefs.folderHues };
    if (hue === null) delete next[folder]; else next[folder] = hue;
    setPrefs({ ...prefs, folderHues: next });
    try {
      const written = await patchSettings(() => ({ folderHues: next }));
      setPrefs(written);
    } catch (err) {
      setToast(err instanceof SettingsConflict ? err.message : `That colour could not be saved. ${describeStorageError(err)}`);
    }
  };

  /** The graph's numbers, from its settings panel. The slider paints immediately and the record is written
   *  when the finger comes up: a slider that waits for a transaction stutters, and a slider that never
   *  writes forgets. */
  const setGraph = (next: Settings["graph"]) => setPrefs({ ...prefs, graph: next });
  // The value is passed in rather than read back from `prefs`: a checkbox and its write happen in the same
  // handler, and reading the record there would read the one from before the click and undo it.
  const commitGraph = async (graph: Settings["graph"]) => {
    try {
      const written = await patchSettings(() => ({ graph }));
      setPrefs(written);
    } catch (err) {
      setToast(err instanceof SettingsConflict ? err.message : `Those graph settings could not be saved. ${describeStorageError(err)}`);
    }
  };

  /** Stores the editor's mode. The note keeps the mode it was switched to even if the write fails: the
   *  preference is a convenience, and losing a keystroke over it would not be. */
  const setEditorMode = async (mode: Settings["editor"]["mode"]) => {
    const next = { ...prefs, editor: { ...prefs.editor, mode } };
    setPrefs(next);
    writeMirror(toMirror(next, devicePrefersDark()));
    try {
      const written = await patchSettings((cur) => ({ editor: { ...cur.editor, mode } }));
      setPrefs(written);
      writeMirror(toMirror(written, devicePrefersDark()));
    } catch {
      // the mode stays for this session; the next successful settings write stores it
    }
  };
  const setThemeMode = async (mode: Settings["theme"]) => {
    const next = { ...prefs, theme: mode };
    setPrefs(next);
    applyTheme(resolveTheme(mode, devicePrefersDark()));
    applyAccent(accentTokens(next.accentHue, resolveTheme(mode, devicePrefersDark())));
    writeMirror(toMirror(next, devicePrefersDark()));
    try {
      const written = await patchSettings(() => ({ theme: mode }));
      setPrefs(written);
      writeMirror(toMirror(written, devicePrefersDark()));
      setPrefsProblems((p) => p.filter((x) => x.field !== "theme"));
    } catch (err) {
      setToast(err instanceof SettingsConflict ? err.message : `The theme could not be saved. ${describeStorageError(err)}`);
    }
  };
  const toggleTheme = () => { void setThemeMode(theme === "dark" ? "light" : "dark"); };

  /** Following the device means following it while the app is open, not only at load: a phone that switches
   *  to dark at sunset should not need a reload. Subscribed only while the choice is "system", so an explicit
   *  Light or Dark is never overridden by the device. */
  /** The latest preferences, for a listener that must outlive re-renders: it reads this instead of closing
   *  over a render's copy, so it never has to be torn down and rebuilt when an unrelated preference changes. */
  const prefsNow = useRef(prefs);
  prefsNow.current = prefs;
  useEffect(() => {
    if (prefs.theme !== "system") return;
    let query: MediaQueryList;
    try {
      query = window.matchMedia("(prefers-color-scheme: dark)");
    } catch {
      return;
    }
    const follow = () => {
      const cur = prefsNow.current;
      const resolved = resolveTheme("system", devicePrefersDark());
      applyTheme(resolved);
      applyAccent(accentTokens(cur.accentHue, resolved));
      writeMirror(toMirror(cur, devicePrefersDark()));
    };
    query.addEventListener("change", follow);
    // Two ways a change used to be lost, both closed by this one call. A browser tells a media query list
    // about a change at its next rendering update, and a list made after the change already knows the new
    // answer, so it never reports one. The listener used to be rebuilt on every preference change, so a
    // device flip landing in that window was never seen (about one run in a hundred when a settings write
    // finished at the wrong moment). And choosing System paints with the answer at the click, before this
    // effect has run. Reconciling here reads the device as it is now. The subscription itself now depends
    // only on the mode, so unrelated preference changes no longer rebuild it.
    follow();
    return () => query.removeEventListener("change", follow);
  }, [prefs.theme]);

  /** The slider paints and mirrors on every step, which costs nothing, and the record is written once, when
   *  the person lets go (pointer up, key up, or leaving the control). Dragging across the range is up to 360
   *  steps; it is one write. `pendingHue` is the value not yet written, so a release with nothing new to
   *  save writes nothing, and a second drag during a slow write is not overwritten by the first one's answer. */
  const pendingHue = useRef<number | null>(null);
  const setAccentHue = (hue: number) => {
    pendingHue.current = hue;
    const next = { ...prefs, accentHue: hue };
    setPrefs(next);
    applyAccent(accentTokens(hue, theme));
    writeMirror(toMirror(next, devicePrefersDark()));
  };
  const commitAccentHue = async () => {
    const hue = pendingHue.current;
    if (hue === null) return;
    pendingHue.current = null;
    try {
      const written = await patchSettings(() => ({ accentHue: hue }));
      // Keep the hue on screen if the person has already moved on; take everything else from the record.
      setPrefs((cur) => ({ ...written, accentHue: pendingHue.current ?? cur.accentHue }));
      writeMirror(toMirror({ ...written, accentHue: pendingHue.current ?? written.accentHue }, devicePrefersDark()));
      setPrefsProblems((p) => p.filter((x) => x.field !== "accentHue"));
    } catch (err) {
      setToast(err instanceof SettingsConflict ? err.message : `The accent could not be saved. ${describeStorageError(err)}`);
    }
  };

  /** Saves one shortcut. The record is merged inside the write, so two tabs changing different preferences
   *  both land, and the screen takes what the record says afterwards. `null` removes the override. */
  const setHotkey = useCallback(async (command: string, binding: string | null) => {
    try {
      const written = await patchSettings((cur) => {
        const next = { ...cur.hotkeys };
        if (binding === null) delete next[command]; else next[command] = binding;
        return { hotkeys: next };
      });
      setPrefs((p) => ({ ...p, hotkeys: written.hotkeys, rev: written.rev }));
      // A shortcut that was dropped on load is gone from the record now (every write is validated), so its note goes too.
      setPrefsProblems((ps) => ps.filter((x) => x.field !== `hotkeys.${command}`));
    } catch (err) {
      setToast(err instanceof SettingsConflict ? err.message : `The shortcut could not be saved. ${describeStorageError(err)}`);
    }
  }, []);

  const resetPreferences = async () => {
    const yes = await ask({
      title: "Reset preferences?",
      message: "Every preference on this device goes back to its defaults. Your notes are not touched.",
      confirmLabel: "Reset preferences",
      destructive: true,
    });
    if (!yes) return;
    try {
      await resetSettings();
      await clearLegacyPreferences();
      setPrefs(DEFAULT_SETTINGS);
      setPrefsProblems([]);
      setPrefsNote(null);
      pendingHue.current = null;
      applyTheme(resolveTheme(DEFAULT_SETTINGS.theme, devicePrefersDark()));
      applyAccent(accentTokens(DEFAULT_SETTINGS.accentHue, resolveTheme(DEFAULT_SETTINGS.theme, devicePrefersDark())));
      writeMirror(toMirror(DEFAULT_SETTINGS, devicePrefersDark()));
      setToast("Preferences reset to the defaults.");
    } catch (err) {
      alert(`The preferences could not be reset. ${describeStorageError(err)}`);
    }
  };

  const dayTitle = () => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`; };
  const openDaily = () => {
    const t = dayTitle();
    const found = findByTitle(live, t);
    if (found) openNote(found.id); else create(t, "Daily", `# ${t}\n\n`);
  };
  const quickCapture = (text: string) => {
    const t = dayTitle();
    // Live notes only: a trashed "Today" must not be the note a capture appends to, because nobody can
    // see it. With none live, the capture starts a fresh one.
    const found = findByTitle(live, t);
    if (found) session.run(appendCapture({ noteId: found.id, text }));
    else create(t, "Daily", `# ${t}\n\n- ${text}\n`);
  };

  useEffect(() => {
    if (!activeId) return;
    let cancelled = false;
    readRevisions(activeId)
      .then((list) => { if (!cancelled) setRevs({ noteId: activeId, list }); })
      .catch(() => { if (!cancelled) setRevs({ noteId: activeId, list: [] }); });
    return () => { cancelled = true; };
  }, [activeId]);

  useEffect(() => {
    if (!toast) return;
    const t = setTimeout(() => setToast(null), 8000);
    return () => clearTimeout(t);
  }, [toast]);

  useEffect(() => {
    const h = (e: KeyboardEvent) => {
      // The focus kind comes from the element the event happened on, not from document.activeElement:
      // the two differ whenever the event is dispatched at something other than what has focus, and the
      // question the table asks is where the key was pressed.
      const el = (e.target as HTMLElement | null) ?? (document.activeElement as HTMLElement | null);
      const editable = Boolean(el && (el.tagName === "INPUT" || el.tagName === "TEXTAREA" || el.isContentEditable));
      const stroke = { key: e.key, metaKey: e.metaKey, ctrlKey: e.ctrlKey, shiftKey: e.shiftKey, altKey: e.altKey, isComposing: e.isComposing };
      const isNoteBody = Boolean(el && el === bodyEl.current);
      let binding = resolve(stroke, editable ? "textField" : "other", bindings);
      if (!binding && isNoteBody && programmaticWrite.current) {
        // The one exception to `notTextField`: a command wrote this body, so the browser has no entry to
        // undo and the app's history is the only place the previous text exists. Only undo and redo are
        // taken this way - a bare "/" must still reach the field.
        const own = resolve(stroke, "other", bindings);
        if (own && (own.command === "edit.undo" || own.command === "edit.redo")) binding = own;
      }
      if (!binding) return;
      if (binding.command === "palette.toggle") { e.preventDefault(); setPalette((p) => !p); return; }
      // The default is prevented only when the command layer actually reversed something, so the
      // browser's own undo still works inside the textarea when the session has nothing to reverse.
      if (binding.command === "edit.undo" || binding.command === "edit.redo") {
        if (undoRoute({ inTextField: editable, isNoteBody, programmatic: programmaticWrite.current }) !== "app") return;
        // The caret goes back where the person left it, clamped to the text the undo produced: the field is
        // re-rendered from state, and without this the caret would land at the end of the note.
        const field = el && (el.tagName === "TEXTAREA" || el.tagName === "INPUT") ? (el as HTMLTextAreaElement) : null;
        const caret = field ? field.selectionStart : null;
        const out = binding.command === "edit.undo" ? session.undo() : session.redo();
        if (!out.ok) return;
        e.preventDefault();
        // The bit stays set through an app undo and redo: the body is still command-written, so redo has to
        // reach the app from inside the field too. Only a real keystroke in the body hands it back.
        if (field && caret !== null) {
          requestAnimationFrame(() => {
            field.focus();
            const at = Math.min(caret, field.value.length);
            field.setSelectionRange(at, at);
          });
        }
      }
    };
    window.addEventListener("keydown", h);
    return () => window.removeEventListener("keydown", h);
  }, [session, bindings]);

  const templates = useMemo(() => live.filter((n) => n.folder === "Templates"), [live]);
  const fromTemplate = (t: Note) => {
    const title = uniqueTitle(live, t.title + " " + dayTitle());
    create(title, "", t.content.replace(/^#\s+.*$/m, "# " + title));
  };
  const newTemplate = () => {
    if (!folders.includes("Templates")) session.run(createFolder({ name: "Templates" }));
    create("New template", "Templates", "## When to use\n\n\n## Sections\n\n- \n");
  };

  const actions: PaletteAction[] = [
    { id: "undo", label: session.undoLabel() ? `Undo ${session.undoLabel()}` : "Undo", hint: "session", shortcut: labelFor("edit.undo", bindings) ?? undefined, run: () => { session.undo(); } },
    { id: "redo", label: session.redoLabel() ? `Redo ${session.redoLabel()}` : "Redo", hint: "session", shortcut: labelFor("edit.redo", bindings) ?? undefined, run: () => { session.redo(); } },
    { id: "new", label: "New note", hint: "note", run: () => create() },
    { id: "bookmark", label: "Add bookmark…", hint: "link", run: () => setBookmarkOpen(true) },
    { id: "folder", label: "New folder", run: newFolder },
    { id: "today", label: "Open today's daily note", hint: dayTitle(), run: openDaily },
    { id: "theme", label: `Switch to ${theme === "dark" ? "light" : "dark"} theme`, run: toggleTheme },
    // Two lists that open inside the palette rather than closing it. The theme switch above stays as it is:
    // it is the one keystroke a person who flips themes all day uses, and a page in front of it would be a
    // step added to the path that was already the shortest.
    {
      id: "themepick",
      label: "Theme…",
      hint: "light, dark or the device",
      sub: [
        { id: "theme:light", label: "Light", hint: prefs.theme === "light" ? "current" : undefined, run: () => { void setThemeMode("light"); } },
        { id: "theme:dark", label: "Dark", hint: prefs.theme === "dark" ? "current" : undefined, run: () => { void setThemeMode("dark"); } },
        { id: "theme:system", label: "Match the device", hint: prefs.theme === "system" ? "current" : undefined, run: () => { void setThemeMode("system"); } },
      ],
    },
    {
      id: "sort",
      label: "Sort notes by…",
      hint: "the order of the notes list",
      sub: LIST_SORTS.map((sort) => ({
        id: "sort:" + sort.mode,
        label: sort.label,
        hint: sortBy === sort.mode ? "current" : undefined,
        run: () => { writeListSort(sort.mode); },
      })),
    },
    { id: "tplnew", label: "New template", hint: "Templates", run: newTemplate },
    ...templates.map((t) => ({ id: "tpl:" + t.id, label: "New note from template: " + t.title, hint: "template", run: () => fromTemplate(t) })),
    { id: "search", label: "Search notes", run: () => { setTab("notes"); setOpen(false); document.getElementById("note-search")?.focus(); } },
    { id: "graph", label: "Open graph", run: () => { setTab("graph"); setOpen(false); } },
    { id: "ai", label: "Open AI", run: () => { setAiSetup(false); setTab("ai"); setOpen(false); } },
    { id: "more", label: "Settings, backup and import", run: () => { setTab("settings"); setOpen(false); } },
    { id: "export", label: "Export backup (.json)", run: exportAll },
    { id: "exportmd", label: "Export as Markdown files (.zip)", hint: "vault", run: exportVault },
    { id: "import", label: "Import backup or .md file", run: () => fileRef.current?.click() },
    { id: "trash", label: `Trash (${trashed.length})`, hint: "deleted notes", run: () => { setTrashOpen(true); setOpen(false); setTab("notes"); } },
    ...spaceList.live.map((space) => ({ id: "space:" + space.id, label: `Open space: ${space.name}`, hint: "space", run: () => { void switchToSpace(space.id); } })),
    { id: "spacenew", label: "New space…", hint: "space", run: () => { void createSpaceNow(); } },
  ];

  /** Stores the files and writes the references into the note.
   *
   *  `index` is where the references go. A drop, a paste and the menu's Attach item pass nothing and the
   *  reference lands at the end of the note, which is what they have always done; the toolbar's Image tool
   *  passes the caret, because someone writing in the middle of a note who presses Image expects the
   *  picture there and not at the bottom of the page.
   *
   *  Returns how many characters it inserted at `index`, so the caller can put the caret after them, or
   *  null when nothing was written (a refusal, a file that could not be stored, an append). */
  const attachTo = async (id: string, files: File[], index?: number): Promise<number | null> => {
    const refused = refuseWrite();
    if (refused) { setToast(refused); return null; }
    // Storing the bytes can fail (a full phone, a browser that refuses storage). Nothing may be written
    // into the note until it has not: a reference to bytes that are not here is a broken note, and the
    // rejection used to escape unhandled, so the person was told nothing at all.
    // A paste or a drop can carry several files, so each is stored on its own: one file that cannot be
    // stored does not take the others with it, and it is named in the message that says so.
    const parts: string[] = [];
    const failed: string[] = [];
    const tooLarge: string[] = [];
    for (const f of files) {
      let a: Awaited<ReturnType<typeof putFile>>;
      try {
        a = await putFile(f);
      } catch (err) {
        // A file that is too large is a rule, not a broken device: it is named with its size and the
        // limit, and the files beside it in the same paste still attach.
        if (err instanceof AttachmentTooLarge) { tooLarge.push(err.message); continue; }
        setStorageProblem(describeStorageError(err));
        failed.push(f.name);
        continue;
      }
      const isImg = (f.type || "").startsWith("image/");
      const ref = "attach:" + a.id;
      parts.push(isImg ? "\n![](" + ref + ")\n" : "\n[" + a.name.replace(/[\[\]]/g, "") + "](" + ref + ")\n");
    }
    const said = [...tooLarge, ...(failed.length ? [failed.length === 1 ? `"${failed[0]}" could not be attached.` : `${failed.length} files could not be attached: ${failed.join(", ")}.`] : [])];
    if (said.length) setToast(said.join(" "));
    if (!parts.length) return null;
    // Through the command layer, so the reference is one more thing Undo can take back with everything
    // else. The bytes stay in the file store when an undo removes the reference: they are unreferenced,
    // not lost, and dropping them here is how an undo would become data loss.
    const text = parts.join("");
    const out = index === undefined
      ? session.run(appendToNote({ noteId: id, text, at: Date.now() }))
      : session.run(insertText({ noteId: id, index, text, at: Date.now() }));
    if (!out.ok) { setToast(out.reason); return null; }
    // The attach used to succeed in silence, so the only Undo on screen was the one in the command palette.
    // Naming it here puts the toast bar's Undo one tap away, with the reference it would take back. When a
    // file in the same paste was refused, that message stays: it is the one that needs reading.
    if (!said.length) setToast(parts.length === 1 ? "Attachment added" : `${parts.length} attachments added`);
    return index === undefined ? null : text.length;
  };

  /** Every note as a .md file in its folder, with the files they reference, in one zip: the way back out that
   *  mirrors the vault import. */
  async function exportVault() {
    try {
      const stored = await allFiles();
      const { files, attachments } = exportWithAttachments(live, stored.map((f) => ({ id: f.id, name: f.name })));
      const total = attachments.reduce((n, a) => n + (stored.find((f) => f.id === a.id)?.size ?? 0), 0);
      if (total > 50 * 1_048_576) {
        const yes = await ask({
          title: "Include the pictures?",
          message: `The pictures these notes reference add up to ${(total / 1_048_576).toFixed(1)} MB, so the archive will be about that size and may take a while to write on a phone.`,
          confirmLabel: "Include them",
        });
        if (!yes) return;
      }
      const byId = new Map(stored.map((f) => [f.id, f] as const));
      const encoder = new TextEncoder();
      const bytes: { path: string; bytes: Uint8Array<ArrayBuffer> }[] = [];
      for (const a of attachments) {
        const file = byId.get(a.id);
        if (file) bytes.push({ path: a.path, bytes: new Uint8Array(await file.blob.arrayBuffer()) });
      }
      const blob = writeZip([...files.map((f) => ({ path: f.path, bytes: encoder.encode(f.text) })), ...bytes]);
      const a = document.createElement("a");
      a.href = URL.createObjectURL(blob);
      a.download = `MindCraft vault ${new Date().toISOString().slice(0, 10)}.zip`;
      a.click();
      URL.revokeObjectURL(a.href);
      setToast(`${files.length} notes${bytes.length ? ` and ${bytes.length} files` : ""} exported as Markdown.`);
    } catch {
      setToast("The export could not be written.");
    }
  }

  async function exportAll() {
    try {
      const stored = await allFiles();
      const total = stored.reduce((n, f) => n + f.size, 0);
      const approx = Math.round((total * 1.34) / 1_048_576);
      if (total > 50 * 1_048_576) {
        const yes = await ask({
          title: "Include the attachments?",
          message: `Your attachments add up to ${(total / 1_048_576).toFixed(1)} MB, so the backup will be about ${approx} MB and may take a while to write on a phone.`,
          confirmLabel: "Include them",
        });
        if (!yes) return;
      }
      const { blob, fileCount, bytes } = await buildBackup(notes, folders, await allRevisions(notes.map((n) => n.id)), prefs);
      const a = document.createElement("a");
      a.href = URL.createObjectURL(blob);
      a.download = `mindcraft-backup-${new Date().toISOString().slice(0, 10)}.json`;
      a.click();
      setTimeout(() => URL.revokeObjectURL(a.href), 120_000);
      if (fileCount) alert(`Backup saved: ${notes.length} notes and ${fileCount} attached files (${(bytes / 1024).toFixed(0)} KB).`);
    } catch {
      alert("Could not build the backup. Free some space on the device and try again.");
    }
  };
  const importAll = async (f: File) => {
    // An import writes notes and their files. On a failed start it would report notes that are saved
    // nowhere, so it stops before it touches the device at all.
    const refused = refuseWrite();
    if (refused) { alert(refused); return; }
    try {
      if (f.name.endsWith(".md") || f.name.endsWith(".txt")) {
        const text = await f.text();
        const title = f.name.replace(/\.(md|txt)$/, "").slice(0, 200);
        // A file bigger than a note can hold used to be cut at the limit with nothing said, so the end of
        // the document disappeared and the person was left believing the whole file had come in.
        const cut = text.length > NOTE_CONTENT_LIMIT;
        // The note lands in the list, and the editor opens on it only when it is small enough to split and
        // draw in one pass. A note past LARGE_NOTE_CHARS cannot: opening it costs the page a freeze measured
        // at about nineteen seconds for 2 MB, which is longer than the import itself and longer than the
        // person's patience. The row and the message are the evidence the import worked, and the note is on
        // the device before either of them.
        const opens = !cut && text.length <= LARGE_NOTE_CHARS;
        const id = create(title, "", cut ? text.slice(0, NOTE_CONTENT_LIMIT) : text, { open: opens });
        if (!id) return;
        // The note is in the app the moment it is created, but on the device only when the autosave's 250ms
        // debounce fires. Announcing the import before that is a claim a closed tab can falsify - the same
        // window the backup path closed by awaiting its own write - so this waits for the device too.
        try {
          // Through the queue, so an import cannot land in the middle of a purge or overtake an autosave.
          const sent = { notes: workspace.current.notes, folders: workspace.current.folders };
          adoptSaved(sent, await serial(() => saveSpaceNotes(spaceId.current, sent)));
        } catch (err) {
          // The note never reached the device, so it must not stay in the app pretending it did.
          session.undo();
          alert(`"${f.name}" could not be saved on this device, so nothing was imported. ${describeStorageError(err)}`);
          return;
        }
        if (cut) setToast(`"${f.name}" is ${text.length.toLocaleString()} characters and a note holds ${NOTE_CONTENT_LIMIT.toLocaleString()}, so the note was imported with the end cut off.`);
        // A plain .md import used to finish in silence: the row appeared and nothing said the file had been
        // taken. The row is the evidence, and this is the word that goes with it.
        else setToast(`Imported “${f.name}” as a note.`);
        return;
      }
      if (f.size > 300_000_000) { alert(`That file is ${(f.size / 1_048_576).toFixed(0)} MB, too large to open on a phone.`); return; }
      const parsed = parseBackup(await f.text());
      let restored = 0;
      let keptSeparately = 0;
      // file id -> the id its bytes actually landed under. A clash keeps both copies, and the notes that
      // came with that file have to point at the copy that came in with them, not at the file already here.
      const renames = new Map<string, string>();
      const failedFiles: { id: string; name: string }[] = [];
      // Every byte this import writes is remembered: an import that stops must leave the device as it found
      // it, and the bytes are written before the notes so a note never points at a file that is not here yet.
      const createdFiles: string[] = [];
      for (const rec of parsed.files) {
        try {
          const done = await restoreFile({ id: rec.id, name: rec.name, type: rec.type, blob: base64ToBlob(rec.data, rec.type) });
          createdFiles.push(done.id);
          if (done.keptSeparately) { keptSeparately++; renames.set(rec.id, done.id); }
          else restored++;
        } catch {
          // one bad file must not lose the rest of the backup, but a note that points at it cannot come in
          // either: the note would land with a reference to bytes that are not here
          failedFiles.push({ id: rec.id, name: rec.name });
        }
      }
      /** Takes back the bytes this import wrote, for a refusal or a failed write. Best effort: bytes nothing
       *  points at are harmless, and the promise that matters is that no note was touched. */
      const discardFiles = async () => {
        for (const id of createdFiles) await removeFile(id).catch(() => undefined);
      };
      // A note may only be written if every file it references made it. Anything else writes notes whose
      // attachments are missing, which is the one thing an import must never do quietly.
      const referenced = new Set<string>();
      for (const n of parsed.notes) for (const m of n.content.matchAll(/attach:([A-Za-z0-9_-]+)/g)) referenced.add(m[1]);
      const blocking = failedFiles.filter((x) => referenced.has(x.id));
      if (blocking.length) {
        await discardFiles();
        const named = blocking.slice(0, 3).map((x) => `"${x.name}"`).join(", ");
        alert(
          `Nothing was imported: ${blocking.length === 1 ? "a file this backup needs could not be read" : `${blocking.length} files this backup needs could not be read`} (${named}${blocking.length > 3 ? " and more" : ""}). The notes that use ${blocking.length === 1 ? "it" : "them"} were not written either, so this backup brought in no note that points at a file which could not be read.`,
        );
        return;
      }
      if (restored || keptSeparately) await loadAllUrls();
      const incoming = remapAttachmentRefs(parsed.notes, renames);
      const { added: add, keptBoth, keptFileCopies, restored: backFromTrash, alreadyImported, repeatedInFile } = adoptIncoming(notes, incoming, Date.now());
      // a version log belongs to a note this import actually brought in. A file cannot rewrite the
      // history of a note it never imported.
      const ownRevisions = revisionsForImport(parsed.revisions, add.map((n) => n.id));
      if (Object.keys(ownRevisions).length) await importRevisions(ownRevisions).catch(() => 0);
      const back = new Map(backFromTrash.map((n) => [n.id, n]));
      const nextNotes = [...add, ...notes.map((n) => back.get(n.id) ?? n)];
      const nextFolders = Array.from(new Set([...folders, ...parsed.folders]));
      // The report is a claim about what happened. The autosave is on a 250ms debounce, so saying
      // "Imported N notes" before that write commits is a claim the device cannot back up yet: a tab
      // closed in that window leaves the person told about notes that are not there. Write first.
      //
      // And the state is applied only once that write has committed. Applying it first and then failing
      // leaves the app holding an import it has just told the person did not happen: the autosave picks
      // the state up on its next run, so the notes land on the device anyway and the report was false in
      // exactly the case it exists to describe.
      // The notes and the preferences the file carried land together: an import that half applied would
      // leave the interface of a file the person was told had not been imported.
      const importedPrefs: Settings = { ...parsed.settings, rev: prefs.rev + 1 };
      let importedRev: number | undefined;
      try {
        // Through the queue as well as past the flag: an import is the longest write the app makes, and it
        // is the one an autosave or a purge is most likely to interleave with. The notes and the
        // preferences still land in one transaction, so the import cannot half apply.
        importedRev = await serial(async () => {
          const revs = await putRecords([
            { store: DOCS, key: workspaceKey(spaceId.current), value: { notes: nextNotes, folders: nextFolders }, bumpRev: true },
            { store: SETTINGS_STORE, key: SETTINGS_KEY, value: importedPrefs },
          ]);
          return revs[workspaceKey(spaceId.current)];
        });
      } catch (err) {
        await discardFiles();
        alert(`The notes could not be saved on this device, so nothing was imported. ${describeStorageError(err)}`);
        return;
      }
      // The revision this import committed, taken from inside its transaction. This tab is now at that
      // record: reading the revision back here instead would miss a write another tab made in between, and
      // the next save would take itself for uncontested and write over that note.
      adoptCommitted(spaceId.current, { notes: nextNotes, folders: nextFolders }, importedRev);
      setNotes(nextNotes); setFolders(nextFolders);
      setPrefs(importedPrefs);
      setPrefsProblems(parsed.settingsProblems);
      pendingHue.current = null;
      applyTheme(resolveTheme(importedPrefs.theme, devicePrefersDark()));
      applyAccent(accentTokens(importedPrefs.accentHue, resolveTheme(importedPrefs.theme, devicePrefersDark())));
      writeMirror(toMirror(importedPrefs, devicePrefersDark()));
      const skipped = parsed.files.length - restored - keptSeparately;
      const kept = keptSeparately
        ? ` (${keptSeparately} ${keptSeparately === 1 ? "file was" : "files were"} already here, so the incoming copy was kept under a new id)`
        : "";
      // one report per note, and each says which case it was
      const dup = keptFileCopies;
      const dupText = dup.length
        ? ` (${dup.length} ${dup.length === 1 ? "note in the file shared" : "notes in the file shared"} an id with another: ${dup.slice(0, 3).map((n) => `"${n.title}"`).join(", ")}${dup.length > 3 ? " and more" : ""})`
        : "";
      const trashedNow = add.filter((n) => n.deletedAt !== undefined);
      const trashText = trashedNow.length
        ? ` (${trashedNow.length} ${trashedNow.length === 1 ? "note went" : "notes went"} into the trash, because that is where the backup had ${trashedNow.length === 1 ? "it" : "them"}: ${trashedNow.slice(0, 3).map((n) => `"${n.title}"`).join(", ")}${trashedNow.length > 3 ? " and more" : ""})`
        : "";
      const backText = backFromTrash.length
        ? ` (${backFromTrash.length} ${backFromTrash.length === 1 ? "note" : "notes"} you had deleted ${backFromTrash.length === 1 ? "was" : "were"} put back from the trash: ${backFromTrash.slice(0, 3).map((n) => `"${n.title}"`).join(", ")}${backFromTrash.length > 3 ? " and more" : ""})`
        : "";
      const bothNotes = keptBoth.length
        ? ` (${keptBoth.length} ${keptBoth.length === 1 ? "note was" : "notes were"} already on this device, so both copies are kept: ${keptBoth.slice(0, 3).map((n) => `"${n.title}"`).join(", ")}${keptBoth.length > 3 ? " and more" : ""})`
        : "";
      const skipReasons = new Map<string, number>();
      for (const s of parsed.noteSkips) skipReasons.set(s.reason, (skipReasons.get(s.reason) ?? 0) + 1);
      const tooBig = parsed.noteSkips
        .filter((s) => s.reason === "content too large")
        .map((s) => `"${s.title ?? "untitled"}" (${(s.size ?? 0).toLocaleString()} characters, limit ${NOTE_CONTENT_LIMIT.toLocaleString()})`);
      const skipText = [
        ...Array.from(skipReasons, ([reason, n]) => `${n} ${reason}`),
        ...(tooBig.length ? [`too large to hold: ${tooBig.join(", ")}`] : []),
      ].join(", ");
      const skippedNotes = parsed.noteSkips.length ? ` (${parsed.noteSkips.length} of ${parsed.noteCount} notes not imported: ${skipText})` : "";
      const alreadyText = alreadyImported ? ` (${alreadyImported} already imported, so not added again)` : "";
      const repeatText = repeatedInFile.length === 1
        ? ` (the file listed "${repeatedInFile[0].title}" ${repeatedInFile[0].times} times, so it was added once)`
        : repeatedInFile.length > 1
          ? ` (${repeatedInFile.length} notes were listed more than once, so each was added once: ${repeatedInFile.slice(0, 3).map((r) => `"${r.title}"`).join(", ")}${repeatedInFile.length > 3 ? " and more" : ""})`
          : "";
      const nNote = (n: number) => `${n} ${n === 1 ? "note" : "notes"}`;
      const nFile = (n: number) => `${n} ${n === 1 ? "file" : "files"}`;
      // A preference is never a reason to refuse a notebook, so what could not be read is said here and
      // the defaults take its place. A backup written before version 4 has no preferences in it at all.
      // "Adjusted or reset", not "back at the default": a value out of range is clamped rather than reset,
      // so a uiFontSize of 9999 comes back as the largest allowed size, not as the default.
      const prefsText = !parsed.settingsInFile
        ? " This backup has no preferences in it, so they are back at the defaults."
        : parsed.settingsProblems.length
          ? ` ${parsed.settingsProblems.length} preference${parsed.settingsProblems.length === 1 ? "" : "s"} in this backup could not be read, so ${parsed.settingsProblems.length === 1 ? "it was" : "they were"} adjusted or reset.`
          : "";
      // A note can come in pointing at a file the backup did not carry: the device it came from already had
      // that reference dangling. Saying how many is the difference between a missing picture found later and
      // one accounted for now.
      const missingText = parsed.missingRefs.length
        ? ` ${parsed.missingRefs.length} ${parsed.missingRefs.length === 1 ? "note points" : "notes point"} at an attached file this backup does not carry, so ${parsed.missingRefs.length === 1 ? "it is" : "they are"} still missing.`
        : "";
      // A record with no id or no title is kept, not dropped: the id or the title is rebuilt and the note's
      // text is untouched. That is still a change to what the file said, so it is said out loud.
      const repaired = parsed.repairs;
      const repairedText = [
        repaired.beyondLimit ? `${repaired.beyondLimit} past the ${NOTE_LIMIT}-note limit` : "",
        repaired.ids ? `${repaired.ids} with no usable id` : "",
        repaired.titles ? `${repaired.titles} with no title` : "",
      ].filter(Boolean);
      const repairedNote = repairedText.length ? ` ${repairedText.join(", ")} ${repairedText.length === 1 ? "was" : "were"} repaired so the ${repairedText.length === 1 ? "note" : "notes"} could come in.` : "";
      alert(`Imported ${nNote(add.length)}${alreadyText}${restored ? ` and ${nFile(restored)} attached` : ""}${skipped > 0 ? ` (${nFile(skipped)} could not be read)` : ""}${skippedNotes}${repeatText}${dupText}${trashText}${bothNotes}${backText}${kept}${prefsText}${repairedNote}${missingText}`);
    } catch (e) { alert(e instanceof BackupError ? e.message : "Could not read that file."); }
  };

  /** An Obsidian vault: read it, store its files, and commit its notes as one step.
   *
   *  The same rule as every other import in this app: nothing is announced before it is on the device, and a
   *  failed write takes back both the notes and the bytes it stored. */
  const runVaultImport = useCallback(async (
    openReader: () => VaultReader | Promise<VaultReader>,
    signal: AbortSignal,
    onProgress: (p: ImportProgress) => void,
  ): Promise<VaultResult> => {
    const refused = refuseWrite();
    if (refused) throw new Error(refused);
    const reader = await openReader();
    const fileIds: string[] = [];
    // The device's own numbers, read now: the import's budget is whatever is left minus a headroom, so the
    // app never picks a size for a phone it cannot see. A browser that will not say falls back inside
    // lib/vault-import.ts, and the sheet says which path ran.
    const storage = await navigator.storage?.estimate?.().then((e) => ({ quota: e.quota, usage: e.usage })).catch(() => null) ?? null;
    const result = await importVault(reader, workspace.current.notes, {
      storeFile: async (blob, name, type) => {
        const id = crypto.randomUUID ? crypto.randomUUID().replace(/-/g, "").slice(0, 20) : Math.random().toString(36).slice(2, 14) + Date.now().toString(36);
        const stored = await restoreFile({ id, name: name.slice(0, 200), type, blob });
        fileIds.push(stored.id);
        return { id: stored.id };
      },
      commit: (newNotes, newFolders) => {
        const token = stageVault(newNotes, newFolders);
        const out = session.run(vaultImport({ token, fileIds: fileIds.join(",") }));
        if (!out.ok) setToast(out.reason);
        return out.ok;
      },
      onProgress,
      signal,
      storage,
    });
    if (result.cancelled || result.notes === 0) return result;
    vaultFiles.current = fileIds;
    try {
      // Written before it is reported, for the reason the .md import writes first: a note that is only in
      // the app is a note a closed tab takes away, and the sheet would have said it arrived.
      const sent = { notes: workspace.current.notes, folders: workspace.current.folders };
      adoptSaved(sent, await serial(() => saveSpaceNotes(spaceId.current, sent)));
    } catch (err) {
      session.undo();
      for (const id of fileIds) await removeFile(id).catch(() => undefined);
      throw new Error(`The vault was read, but this device could not save the notebook, so nothing was imported. ${describeStorageError(err)}`);
    }
    return result;
  }, [refuseWrite, session, serial, adoptSaved]);

  /** The sheet's own undo: the notes in one step, and the bytes the import stored with them. */
  const undoVaultImport = useCallback(() => {
    const out = session.undo();
    if (!out.ok) { setToast(out.reason); return; }
    for (const id of vaultFiles.current) void removeFile(id);
    vaultFiles.current = [];
  }, [session]);

  const eraseAll = async () => {
    const yes = await ask({
      title: "Erase everything?",
      message: "Every note, every folder, the semantic index and saved API keys go from this device. This cannot be undone.",
      confirmLabel: "Erase everything",
      destructive: true,
    });
    if (!yes) return;
    // A purge has to be the last word. Cancel the autosave waiting on its debounce, stop any new write from
    // landing, and let the writes already asked for finish: otherwise a timer armed a moment before this
    // purge fires afterwards and writes the notes straight back. The store refuses writes while it lasts,
    // which is the same refusal mechanism a failed start uses, so no writer can slip through it.
    if (saveTimer.current) { clearTimeout(saveTimer.current); saveTimer.current = null; }
    // The barrier is the queue, drained before the flag goes up. Waiting on a write here would be a write
    // the flag has already refused (StorePurging), and the catch around it would swallow that refusal: the
    // purge would then clear the device while an autosave was still in flight. Draining first means every
    // write already asked for has committed, and the flag then stops anything new.
    try { await serial(async () => undefined); } catch { /* a failed write has already been reported */ }
    purging.current = true;
    semantic.cancel();
    semanticQuery.current?.abort();
    setPurgeInProgress(true);
    broadcastSemanticErase();
    // Every step used to be swallowed, and the page reloaded whatever happened. A purge that half worked
    // then looked exactly like one that worked: the app came back with some of the notes still there, or
    // with the offline copy still able to restore them, and nothing said so.
    const failures: string[] = [];
    try { await clearAllStored(); } catch { failures.push("the saved notes"); }
    try { await clearDocs(); } catch { failures.push("the note documents"); }
    try { await clearSemantic(); } catch { failures.push("the semantic index"); }
    // The preferences are device data like any other: erase-all that left a colour behind is a habit of
    // leaving things behind (ADR-0012 amendment 1, rule 8).
    try { await resetSettings(); await clearLegacyPreferences(); } catch { failures.push("the saved preferences"); }
    try { Object.keys(localStorage).filter((k) => k.startsWith("mindcraft:") || k.startsWith("mdcraft:")).forEach((k) => localStorage.removeItem(k)); sessionStorage.clear(); } catch { failures.push("the saved settings"); }
    try { await clearFiles(); } catch { failures.push("the attached files"); }
    try { for (const k of await caches.keys()) await caches.delete(k); for (const r of await navigator.serviceWorker.getRegistrations()) await r.unregister(); } catch { failures.push("the offline copy"); }
    // What is left is a question for the device, not for the list of steps that threw: a step can throw
    // after it has already removed the data (clearAllStored deletes the workspace document before the
    // database clear that follows it fails), and then the report would name something that is gone.
    const left: string[] = [];
    let remaining: Workspace | null = null;
    try {
      const doc = await readDoc<Workspace>(spaceId.current ? workspaceKey(spaceId.current) : WORKSPACE_KEY);
      remaining = doc;
      if (doc && (doc.notes.length || doc.folders.length)) left.push(`${doc.notes.length} ${doc.notes.length === 1 ? "note" : "notes"}`);
    } catch { left.push("notes that could not be read back"); }
    try { if (await countSemanticRows()) left.push("the semantic index"); } catch { left.push("the semantic index could not be checked"); }
    // Version history lives in the same store as the notes, one `revisions:<id>` record per note, and it
    // holds the note's text. A purge that cleared the workspace record but not those records has not
    // erased the notes: it has erased the list they were in.
    try {
      const versions = (await docKeys()).filter((k) => k.startsWith("revisions:")).length;
      if (versions) left.push(`${versions} saved ${versions === 1 ? "version" : "versions"} of notes`);
    } catch { /* nothing readable to report */ }
    try { const files = await listFiles(); if (files.length) left.push(`${files.length} attached ${files.length === 1 ? "file" : "files"}`); } catch { /* nothing readable to report */ }
    try { if (Object.keys(localStorage).some((k) => k.startsWith("mindcraft:") || k.startsWith("mdcraft:"))) left.push("saved settings"); } catch { /* nothing readable to report */ }
    try { if (await readRecord(SETTINGS_STORE, SETTINGS_KEY)) left.push("saved preferences"); } catch { left.push("preferences that could not be read back"); }
    try { const cachesLeft = (await caches.keys()).length; const regs = (await navigator.serviceWorker.getRegistrations()).length; if (cachesLeft || regs) left.push("the offline copy"); } catch { /* nothing readable to report */ }
    if (left.length) {
      // The list on screen still shows what was erased: the app was holding the notes in memory and the
      // purge removed them from the device only. Put the device's answer on screen before saying anything
      // about it, so the count in the header and the report cannot disagree.
      // The app keeps running and the person can try again, so writing is allowed again here. A purge that
      // did not finish used to leave every later save refused for the rest of the session, with nothing
      // saying why: the flag is cleared on exactly the path that reports the failure.
      purging.current = false;
      setPurgeInProgress(false);
      // The purge clears the whole document store, and that takes the list of spaces and the open space's
      // record with it, while this page keeps running with a pointer to a space that is no longer listed.
      // Every note written from here would land in a record no list names: the page would say "Saved", and
      // the next start would not find it. So the page goes back through the same start it opens on, which
      // writes the list again and names a space, and writes are allowed first because that start writes.
      let reopened = false;
      try {
        const again = await ensureSpaces();
        const opened = again.status === "failed" ? null : await openCurrentSpace();
        if (opened && opened.status === "ready") {
          spaceId.current = opened.space.id;
          setSpaceName(opened.space.name);
          void refreshSpaces();
          setNotes(opened.notes);
          setFolders(opened.folders);
          setActiveId(null);
          setOpen(false);
          reopened = true;
        }
      } catch { /* the report below says what is still on the device; the page falls back to that answer */ }
      if (!reopened) {
        if (remaining) { setNotes(remaining.notes); setFolders(remaining.folders); }
        else { setNotes([]); setFolders([]); setActiveId(null); setOpen(false); }
      }
      // No reload: the person has to see this and be able to try again, and a reload would wipe the only
      // report of what is still on the device.
      const failedText = failures.length ? ` The step that failed: ${failures.join(", ")}.` : "";
      alert(`Not everything could be erased. Still on this device: ${left.join(", ")}.${failedText} Nothing was reloaded, so you can try again.`);
      return;
    }
    location.reload();
  };

  const activeFolder = live.find((n) => n.id === activeId)?.folder ?? "";
  /** The tree is built only when it is on screen. It used to be built on every render, including the
   *  renders a keystroke in the search field causes, and the results pane is what shows while there is a
   *  query - so every letter typed paid for a list nobody was looking at. */
  /** The folders the notes tree draws. Bookmarks is a place of its own with its own list, so its folder is
   *  not repeated here: one item kind, one list (the split Ahmed asked for). */
  const treeFolders = allFolders.filter((f) => f !== BOOKMARKS_FOLDER && !f.startsWith(`${BOOKMARKS_FOLDER}/`));

  /** The notes tree as one flat list of rows, because the list that draws it draws a window.
   *
   *  It used to be nested markup: a div per folder holding a row per note, all of it built on every render.
   *  At the size a notebook reaches (his imported vault is already in the hundreds, and the app's own ceiling
   *  is 5000) that is thousands of elements the browser styles, lays out and paints again on every keystroke
   *  in the search box, whether or not the tree is even the thing on screen. A window over a flat model keeps
   *  the DOM the size of a screenful, and the order of the model is still the order of the DOM, so what a
   *  screen reader walks is still the notebook.
   *
   *  A folder's own row is a row like any other: it carries the toggle, the colour and the count, so a
   *  collapsed folder costs one row and nothing else. */
  type TreeRow =
    | { key: string; kind: "head"; label: string; count: number; colour: string; folder?: string; depth: number; collapsed?: boolean }
    | { key: string; kind: "note"; note: Note };

  /** The tree is built only while it is the pane on screen: a query replaces it, and a tag filter replaces it
   *  with its own list, so building either would be work nobody is looking at. */
  const treeOn = !q && !tagFilter && tab !== "bookmarks" && tab !== "favourites";

  const treeRows = useMemo<TreeRow[]>(() => {
    if (!treeOn) return [];
    const rows: TreeRow[] = [];
    const loose = sortNotes(live.filter((n) => !n.folder && !isBookmark(n)), sortBy, (n) => noteTags(n));
    if (loose.length) {
      rows.push({ key: "h:unfiled", kind: "head", label: "Unfiled", count: loose.length, colour: "hsl(227 62% 52%)", depth: 0 });
      for (const n of loose) rows.push({ key: "n:" + n.id, kind: "note", note: n });
    }
    for (const f of treeFolders) {
      // A folder inside a collapsed one is not drawn, which is what the nested version got from returning
      // null for it: the rows simply are not in the model.
      if ([...collapsed].some((c) => f.startsWith(c + "/"))) continue;
      const items = sortNotes(live.filter((n) => n.folder === f), sortBy, (n) => noteTags(n));
      rows.push({
        key: "h:" + f,
        kind: "head",
        label: f.split("/").pop() ?? f,
        count: items.length,
        colour: folderColor(f, prefs.folderHues),
        folder: f,
        depth: f.split("/").length - 1,
        collapsed: collapsed.has(f),
      });
      if (!collapsed.has(f)) for (const n of items) rows.push({ key: "n:" + n.id, kind: "note", note: n });
    }
    return rows;
  }, [treeOn, live, treeFolders, collapsed, sortBy, prefs.folderHues]);

  /** Where the open note sits in the tree, so the window can scroll it into view: a note opened from the
   *  palette, a link or a search result is often far outside the rows that happen to be drawn. */
  const treeActive = useMemo(() => treeRows.findIndex((r) => r.kind === "note" && r.note.id === activeId), [treeRows, activeId]);

  const treeHead = (row: Extract<TreeRow, { kind: "head" }>) => (
    <div className="flex items-center justify-between gap-[var(--gap-2)] px-[var(--gap-3)] pb-[var(--gap-1)] pt-[var(--gap-4)]" style={{ paddingInlineStart: row.depth ? row.depth * 12 : undefined }}>
      {row.folder ? (
        <button
          onClick={() => setCollapsed((s) => { const x = new Set(s); if (row.collapsed) x.delete(row.folder!); else x.add(row.folder!); return x; })}
          className="flex min-w-0 items-center gap-2 text-start text-[10px] font-semibold uppercase tracking-[0.09em] text-dim active:bg-line"
        >
          <span className="h-1.5 w-1.5 shrink-0 rounded-full" style={{ background: row.colour }} />
          <span className="truncate">{row.label}{row.count > 1 ? ` (${row.count})` : ""}</span>
        </button>
      ) : (
        <span className="flex items-center gap-2 text-[10px] font-semibold uppercase tracking-[0.09em] text-dim">
          <span className="h-1.5 w-1.5 rounded-full" style={{ background: row.colour }} />
          {row.label}
        </span>
      )}
      <span className="flex shrink-0 items-center gap-[var(--gap-1)]">
        {row.folder && (
          <>
            <FolderColorMenu folder={row.folder} hue={folderColor(row.folder, prefs.folderHues)} onPick={(value) => setFolderHue(row.folder!, value)} />
            <button aria-label={`New note in ${row.folder}`} onClick={() => create(undefined, row.folder)} className="flex h-[var(--ctl-1)] w-[var(--ctl-1)] items-center justify-center rounded-md text-sm text-dim active:bg-line max-md:h-[var(--ctl-3)] max-md:w-[var(--ctl-3)]">+</button>
          </>
        )}
        <span className="text-[10px] text-dim">{row.count}</span>
      </span>
    </div>
  );

  const treeRow = (i: number) => {
    const row = treeRows[i];
    if (!row) return null;
    if (row.kind === "head") return treeHead(row);
    const n = row.note;
    return <NoteRow key={n.id} id={n.id} title={n.title} written={n.writtenBy === "ai"} preview={previewOf(n)} tags={tagsByNote.get(n.id)} colour={noteColor(n, prefs.folderHues)} onColour={openColour} selected={n.id === activeId && open} onOpen={openNote} onMenu={openNoteMenu} menuOpen={noteMenu?.id === n.id} />;
  };

  const tree = () => (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="flex items-center justify-between px-3 pb-1 pt-2">
        <span className="text-[10px] font-semibold uppercase tracking-[0.09em] text-dim">Notes</span>
        <SortMenu mode={sortBy} onPick={writeListSort} />
      </div>
      {treeRows.length > 0 && (
        <VirtualList
          id="note-tree"
          className="min-h-0 flex-1 px-2"
          padBottom={16}
          count={treeRows.length}
          estimate={(i) => (treeRows[i]?.kind === "head" ? 34 : 60)}
          activeIndex={treeActive >= 0 ? treeActive : undefined}
          revealToken={revealToken}
          label="Notes"
          renderRow={treeRow}
        />
      )}
      {/* Folders can exist with nothing in them, and that is a state a person is in right after making one:
          the tree still draws them, and this line says why there is nothing under them yet. */}
      {live.length === 0 && <p className="px-3 py-2 text-sm text-dim">No notes yet. Tap + to write your first one.</p>}
    </div>
  );

  /** The chip cloud: one row, scrolling sideways.
   *
   *  He wants the tags to cost one row's height, not a box that eats the tree: the chips stay on a single
   *  line and the row scrolls horizontally, so every tag is there and the height never grows with how many
   *  there are. `overscroll-x-contain` keeps a sideways swipe on the chips from dragging the note list
   *  underneath, the fade at the right edge is the sign that more are off to the side, and each chip is
   *  `shrink-0` so a narrow phone truncates nothing.
   */
  const tagsPane = tags.length > 0 && (
    <div className="shrink-0 border-t border-line px-2 pb-2 pt-2" data-testid="tag-cloud">
      <div className="flex items-center justify-between px-2 pb-1">
        <span className="text-xs uppercase tracking-wide text-dim">Tags <span className="opacity-60">{tags.length}</span></span>
        {tagFilter && <button onClick={() => setTagFilter(null)} className="text-xs text-accent">clear</button>}
      </div>
      <div className="tag-cloud relative overflow-x-auto overflow-y-hidden overscroll-x-contain px-1 pb-1" data-testid="tag-cloud-scroll">
        <div className="flex w-max flex-nowrap gap-1">
          {tags.map((t) => (
            <button key={t.tag} onClick={() => setTagFilter(t.tag === tagFilter ? null : t.tag)} className={`shrink-0 whitespace-nowrap rounded-full px-2.5 py-1 text-xs ${t.tag === tagFilter ? "bg-accent text-black" : "bg-panel text-dim"}`}>#{t.tag} <span className="opacity-60">{t.count}</span></button>
          ))}
        </div>
      </div>
    </div>
  );

  /** One tag's notes, drawn through the same window as the tree: picking a tag can easily select hundreds of
   *  notes, and this list had the same "one element per note" cost as the tree did. */
  const taggedActive = useMemo(() => tagged.findIndex((n) => n.id === activeId), [tagged, activeId]);
  const taggedRow = (i: number) => {
    const n = tagged[i];
    if (!n) return null;
    return <NoteRow key={n.id} id={n.id} title={n.title} written={n.writtenBy === "ai"} tags={tagsByNote.get(n.id)} colour={noteColor(n, prefs.folderHues)} onColour={openColour} selected={n.id === activeId && open} onOpen={openNote} onMenu={openNoteMenu} menuOpen={noteMenu?.id === n.id} />;
  };

  const filteredTree = tagFilter ? (
    <div className="flex min-h-0 flex-1 flex-col">
      <p className="px-3 py-2 text-xs text-dim">{tagged.length} note{tagged.length === 1 ? "" : "s"} tagged #{tagFilter}</p>
      {tagged.length === 0 ? (
        <p className="p-4 text-sm text-dim">No notes with that tag.</p>
      ) : (
        <VirtualList
          className="min-h-0 flex-1 px-2"
          padBottom={16}
          count={tagged.length}
          estimate={() => 60}
          activeIndex={taggedActive >= 0 ? taggedActive : undefined}
          revealToken={revealToken}
          label={`Notes tagged ${tagFilter}`}
          renderRow={taggedRow}
        />
      )}
    </div>
  ) : null;

  /** What is in the field, shown in place of the tree while there is a query.
   *
   *  Every match is here now, not the first fifty. The cap was a rendering limit wearing a search limit's
   *  clothes: the pane drew a row per result, so fifty was as many as it could afford. The window draws a
   *  screenful whatever the count is, so the count can be the whole notebook, and the line at the top says
   *  how many notes matched so a person can tell "these are all of them" from "this is a page of them". */
  const resultActive = useMemo(() => {
    const i = displayResults.findIndex((row) => ("note" in row ? row.note.id : row.id) === activeId);
    return i >= 0 ? i : undefined;
  }, [displayResults, activeId]);
  const resultRow = (i: number) => {
    const row = displayResults[i];
    if (!row) return null;
    const n = "note" in row ? row.note : row;
    const detail = "passage" in row ? row.passage.text.replace(/\s+/g, " ").trim().slice(0, 140)
      : snippetTerm(q) ? snippet(n.content, snippetTerm(q)) : (n.folder || "no folder");
    return <NoteResultRow key={n.id} id={n.id} title={n.title} detail={detail} onOpen={openNote} onMenu={openNoteMenu} menuOpen={noteMenu?.id === n.id} />;
  };

  const resultsPane = (
    <div className="flex min-h-0 flex-1 flex-col">
      {submitted?.status && <p role="status" className="px-3 py-2 text-xs text-dim">{submitted.status}</p>}
      {displayResults.length === 0 ? (
        <div className="p-4">
          <p className="text-sm text-dim">Nothing matches &ldquo;{q}&rdquo;.</p>
          {/* When search by meaning is off or has no index, a word search is the only thing that ran, and the
              honest thing to say is that a note saying this in other words would not be found. The offer is
              the way there, not a promise that it will find something. */}
          {!semantic.lookup && (
            <>
              <p className="mt-2 text-xs text-dim">Word search only. A note that says the same thing in other words would not be found.</p>
              <button onClick={() => { setAiSetup(true); setTab("ai"); }} className="mt-2 rounded-lg border border-line px-2.5 py-1.5 text-xs text-dim active:bg-line">
                Search by meaning
              </button>
            </>
          )}
          <button onClick={() => setPalette(true)} className="mt-2 rounded-lg border border-line px-2.5 py-1.5 text-xs text-dim active:bg-line">
            Search everything, or run a command
          </button>
        </div>
      ) : (
        <>
          <p className="px-3 pb-1 pt-2 text-xs text-dim">{displayResults.length} note{displayResults.length === 1 ? "" : "s"}</p>
          <VirtualList
            className="min-h-0 flex-1 px-2"
            padBottom={16}
            count={displayResults.length}
            estimate={() => 64}
            activeIndex={resultActive}
            revealToken={revealToken}
            label="Search results"
            renderRow={resultRow}
          />
        </>
      )}
    </div>
  );

  /** Bookmarks is a place, not a filter: the notes in the Bookmarks folder, each holding a link. Cheap on
   *  purpose - the folder convention and the row, not a fetch, a favicon or a tag. */
  const bookmarkNotes = live.filter(isBookmark);
  // The tag filter belongs to the notebook, not to one list: a tag picked in Notes filters the bookmarks
  // too, which is what "the filter applies to every list" means.
  const shownBookmarks = tagFilter ? bookmarkNotes.filter((n) => hasTag(n, tagFilter)) : bookmarkNotes;
  const bookmarksPane = (
    <div className="flex min-h-0 flex-1 flex-col">
    <div className="min-h-0 flex-1 overflow-auto px-2 pb-4">
      {tagFilter && <p className="px-3 py-2 text-xs text-dim">{shownBookmarks.length} bookmark{shownBookmarks.length === 1 ? "" : "s"} tagged #{tagFilter}</p>}
      {bookmarkNotes.length === 0 ? (
        <div className="flex h-full flex-col items-center justify-center gap-1 px-6 text-center">
          <BookmarksIcon size={22} className="text-line-strong" />
          <p className="text-sm font-medium">Nothing saved yet</p>
          <p className="max-w-[13rem] text-xs text-dim">Paste a link into any note, or save one here to read later.</p>
          <button onClick={() => setBookmarkOpen(true)} className="mt-1 rounded-lg bg-accent px-3 py-1.5 text-xs font-medium text-[rgb(var(--on-accent))]">Save a link</button>
        </div>
      ) : shownBookmarks.length === 0 ? (
        <p className="p-4 text-sm text-dim">No bookmarks tagged #{tagFilter}.</p>
      ) : (
        shownBookmarks.map((n) => <BookmarkRow key={n.id} note={n} onOpen={openNote} />)
      )}
    </div>
    {tagsPane}
    </div>
  );

  /** Favourites is a place of its own, beside Notes and Bookmarks: one list of everything starred, newest
   *  mark first, each row drawn as what it is - a bookmark shows its link, a note shows its preview. A
   *  favourite is a shortcut, not a move: the note stays in its folder, and the tree still lists it. */
  const favouriteNotes = favouritedNotes(live);
  const shownFavourites = tagFilter ? favouriteNotes.filter((n) => hasTag(n, tagFilter)) : favouriteNotes;
  const favouritesPane = (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="min-h-0 flex-1 overflow-auto px-2 pb-4">
        {tagFilter && <p className="px-3 py-2 text-xs text-dim">{shownFavourites.length} favourite{shownFavourites.length === 1 ? "" : "s"} tagged #{tagFilter}</p>}
        {favouriteNotes.length === 0 ? (
          <div className="flex h-full flex-col items-center justify-center gap-1 px-6 text-center">
            <StarIcon size={22} className="text-line-strong" />
            <p className="text-sm font-medium">No favourites yet</p>
            <p className="max-w-[13rem] text-xs text-dim">Open a note and tap the star on its reading bar to keep it here, whichever folder it lives in.</p>
          </div>
        ) : shownFavourites.length === 0 ? (
          <p className="p-4 text-sm text-dim">No favourites tagged #{tagFilter}.</p>
        ) : (
          shownFavourites.map((n) => isBookmark(n)
            ? <BookmarkRow key={n.id} note={n} onOpen={openNote} />
            : <NoteRow key={n.id} id={n.id} title={n.title} written={n.writtenBy === "ai"} preview={previewOf(n)} tags={tagsByNote.get(n.id)} colour={noteColor(n, prefs.folderHues)} onColour={openColour} selected={n.id === activeId && open} onOpen={openNote} onMenu={openNoteMenu} menuOpen={noteMenu?.id === n.id} />)
        )}
      </div>
      {tagsPane}
    </div>
  );

  /** Version and build, for the question "which build is this". The commit is only there when the build
   *  knew it: a local build has none, and inventing one would be worse than saying nothing. */
  const version = process.env.NEXT_PUBLIC_APP_VERSION ?? "";
  const commit = (process.env.NEXT_PUBLIC_BUILD_COMMIT ?? "").slice(0, 7);

  const settingsPane = (
    <div className="motion-in safe-t flex-1 overflow-auto px-5 pb-5 pt-[max(1.25rem,var(--safe-top))]">
      <div className="-ms-2 mb-1 flex items-center gap-1">
        <BackButton onClick={() => setTab("notes")} />
        <h2 className="text-xl font-semibold">Settings</h2>
      </div>
      <p className="mb-6 text-sm text-dim">{live.length} notes · stored only on this device · open source (Apache-2.0)</p>

      <h3 className="mb-2 text-xs font-semibold uppercase tracking-wide text-dim">Appearance</h3>
      <div className="mb-3 flex gap-2">
        {(["dark", "light", "system"] as const).map((mode) => (
          <button
            key={mode}
            onClick={() => void setThemeMode(mode)}
            // The choice, not the result: "System" is never the resolved theme, so pressing it has to be
            // read from what was chosen or it would look unpressed while it is doing its job.
            aria-pressed={prefs.theme === mode}
            className={`flex-1 rounded-lg px-4 py-3 ${prefs.theme === mode ? "bg-accent font-medium text-black" : "bg-panel active:bg-line"}`}
          >
            {mode === "dark" ? "Dark" : mode === "light" ? "Light" : "System"}
          </button>
        ))}
      </div>
      <p className="mb-3 text-xs text-dim">System follows this device&apos;s light or dark setting, including when it changes.</p>

      <h3 className="mb-2 mt-2 text-xs font-semibold uppercase tracking-wide text-dim">Accent</h3>
      <AccentPicker hue={prefs.accentHue} theme={theme} onHueChange={setAccentHue} onHueCommit={() => void commitAccentHue()} />

      <h3 className="mb-2 mt-6 text-xs font-semibold uppercase tracking-wide text-dim">Keyboard shortcuts</h3>
      <HotkeySettings hotkeys={prefs.hotkeys} dropped={Object.fromEntries(prefsProblems.filter((x) => x.field.startsWith("hotkeys.")).map((x) => [x.field.slice("hotkeys.".length), x.message]))} onChange={(command, binding) => void setHotkey(command, binding)} />

      <h3 className="mb-2 mt-6 text-xs font-semibold uppercase tracking-wide text-dim">Preferences</h3>
      <div className="mb-3 space-y-2">
        {prefsNote && <p className="rounded-lg bg-panel p-3 text-sm text-warning" dir="auto">{prefsNote}</p>}
        {prefsProblems.length > 0 && (
          <div className="rounded-lg bg-panel p-3 text-sm">
            <p className="mb-1">Some saved preferences could not be read, so MindCraft is using the defaults for them:</p>
            <ul className="mb-2 list-disc space-y-0.5 ps-5 text-dim" dir="auto">
              {prefsProblems.map((p) => <li key={p.field}>{p.field}: {p.message}</li>)}
            </ul>
          </div>
        )}
        <button onClick={resetPreferences} className="w-full rounded-lg bg-panel px-4 py-3 text-start active:bg-line">Reset preferences</button>
      </div>

      <h3 className="mb-2 mt-6 text-xs font-semibold uppercase tracking-wide text-dim">Backup</h3>
      <div className="mb-3 space-y-3">
        <button onClick={exportAll} className="w-full rounded-lg bg-panel px-4 py-3 text-start active:bg-line">Export backup (.json)</button>
        <button onClick={() => fileRef.current?.click()} className="w-full rounded-lg bg-panel px-4 py-3 text-start active:bg-line">Import backup or .md file</button>
        <input ref={fileRef} type="file" accept=".json,.md,.txt" hidden onChange={(e) => { const f = e.target.files?.[0]; if (f) importAll(f); e.target.value = ""; }} />
        <button onClick={() => setVaultOpen(true)} className="w-full rounded-lg bg-panel px-4 py-3 text-start active:bg-line" data-testid="import-vault">
          Import an Obsidian vault
          <span className="mt-0.5 block text-xs text-dim">Notes, folders and pictures from a .zip of your vault.</span>
        </button>
        <button onClick={exportVault} className="w-full rounded-lg bg-panel px-4 py-3 text-start active:bg-line" data-testid="export-vault">
          Export as Markdown files
          <span className="mt-0.5 block text-xs text-dim">One .md file per note, inside its folder, in a .zip. Opens in Obsidian and in any text editor.</span>
        </button>
        <button onClick={() => { setTrashOpen(true); setOpen(false); setTab("notes"); }} className="w-full rounded-lg bg-panel px-4 py-3 text-start active:bg-line">Trash ({trashed.length})</button>
        <p className="text-xs text-dim">Clearing browser data erases your notes. Export a backup now and then. A backup holds your notes, folders, attached files and your preferences, so restoring it on a new phone brings everything back.</p>
      </div>

      <RescueSection failed={loadFailed} onConfirm={ask} />

      <h3 className="mb-2 mt-6 text-xs font-semibold uppercase tracking-wide text-dim">This device</h3>
      <div className="mb-3 space-y-3">
        <button onClick={() => setPalette(true)} className="w-full rounded-lg bg-panel px-4 py-3 text-start active:bg-line">Command palette ({labelFor("palette.toggle", bindings) ?? "no shortcut"})</button>
        {installEvt && <button onClick={async () => { installEvt.prompt(); await installEvt.userChoice; setInstallEvt(null); }} className="w-full rounded-lg bg-accent px-4 py-3 font-medium text-black">Install app</button>}
        <p className="rounded-lg bg-panel p-3 text-sm text-dim">To install: Chrome menu ⋮ → <b>Add to Home screen</b> (iPhone Safari: Share → Add to Home Screen).</p>
      </div>

      <h3 className="mb-2 mt-6 text-xs font-semibold uppercase tracking-wide text-dim">Danger zone</h3>
      <button onClick={eraseAll} className="mb-6 w-full rounded-lg bg-red-950 px-4 py-3 text-start text-red-300 active:bg-red-900">Erase all data on this device</button>

      <h3 className="mb-2 mt-6 text-xs font-semibold uppercase tracking-wide text-dim">About</h3>
      <p className="text-xs text-dim">MindCraft {version}{commit ? ` · built from ${commit}` : ""} · Apache-2.0</p>
    </div>
  );

  if (!ready) return <div className="h-dvh bg-bg" />;

  const showSidebar = (tab === "notes" || tab === "bookmarks" || tab === "favourites") && !open && !trashOpen;
  const showMain = open || trashOpen || tab === "graph" || tab === "settings" || tab === "ai";
  const tabs: [Tab, string, React.ReactNode][] = [
    ["notes", "Notes", <NoteIcon key="i" size={18} />],
    ["bookmarks", "Bookmarks", <BookmarksIcon key="i" size={18} />],
    ["graph", "Graph", <GraphIcon key="i" size={18} />],
    ["ai", "AI", <AIMark key="i" size={18} />],
    ["settings", "More", <MoreIcon key="i" size={18} />],
  ];

  return (
    <div className="flex h-dvh flex-col bg-bg text-ink">
      {(save.state === "error" || storageProblem) && (
        <SaveBanner
          message={save.state === "error" ? `Not saved. ${save.error}` : `Storage problem: ${storageProblem}`}
          onRetry={retrySave}
          // A storage problem that is not a failed write is not fixed by trying again: the way out is in
          // Settings, and the banner is the only thing on screen while the start is refusing.
          action={storageProblem ? { label: "What now?", onClick: () => { setOpen(false); setTrashOpen(false); setTab("settings"); } } : undefined}
        />
      )}
      {colourFor && (() => {
        const n = live.find((x) => x.id === colourFor.id);
        if (!n) return null;
        return (
          <>
            <div className="fixed inset-0 z-40" onClick={() => setColourFor(null)} aria-hidden="true" />
            <div role="dialog" aria-label={`Colour for ${n.title}`} className="motion-pop fixed z-50 w-48 rounded-xl border border-line bg-panel p-2 shadow-[var(--shadow-island)]" style={{ left: colourFor.x, top: colourFor.y }}>
              <ColourPalette
                value={chosenColour(n, prefs.folderHues)}
                clearLabel={n.folder ? "Use the folder's colour" : "No colour"}
                onPick={(value) => patch(n.id, { content: withNoteColour(n.content, value) })}
                onDone={() => setColourFor(null)}
              />
            </div>
          </>
        );
      })()}

      {noteMenu && (() => {
        const n = notes.find((x) => x.id === noteMenu.id);
        if (!n) return null;
        return <NoteMenu title={n.title} items={menuItems(n)} trigger={noteMenu.trigger} guardLift={noteMenu.via === "touch"} onClose={() => setNoteMenu(null)} />;
      })()}
      {bookmarkOpen && (
        <BookmarkDialog
          notes={notes}
          onClose={() => setBookmarkOpen(false)}
          onOpenExisting={(id) => { setBookmarkOpen(false); openNote(id); }}
          onAdd={addBookmark}
        />
      )}
      {spaceMenuAt && (
        <SpaceMenu
          live={spaceList.live}
          deleted={spaceList.deleted}
          currentId={spaceId.current}
          trigger={spaceMenuAt}
          onClose={() => setSpaceMenuAt(null)}
          onSwitch={(id) => void switchToSpace(id)}
          onCreate={() => void createSpaceNow()}
          onRename={() => void renameCurrentSpace()}
          onDelete={() => void deleteCurrentSpace()}
          onRestore={(id) => void restoreSpaceNow(id)}
        />
      )}
      {toast && (
        <div className="flex items-center gap-2 border-b border-line bg-panel px-3 py-2 text-sm">
          <span className="min-w-0 flex-1 truncate" dir="auto">{toast}</span>
          {undoable && <button onClick={undoLast} className="shrink-0 rounded-md bg-line px-3 py-1.5 font-medium text-accent">Undo</button>}
          <button onClick={() => setToast(null)} aria-label="Dismiss" className="shrink-0 px-2 text-dim">✕</button>
        </div>
      )}
      <div
        className="flex min-h-0 flex-1 flex-col md:flex-row md:gap-[var(--sheet-gap)] md:p-[var(--sheet-gap)] md:pb-[5.5rem]"
        style={{ "--measure": `${prefs.lineWidth}px` } as React.CSSProperties}
      >
      

      <aside className={`${showSidebar ? "flex" : "hidden"} mx-3 my-3 min-h-0 flex-1 flex-col overflow-hidden rounded-[var(--radius-sheet)] bg-panel shadow-[var(--shadow-sheet)] md:mx-0 md:my-0 md:flex md:w-80 md:flex-none ${tab === "graph" || tab === "settings" ? "md:flex" : ""}`}>
        <div className="safe-t flex flex-wrap items-center justify-between gap-x-[var(--gap-3)] gap-y-[var(--gap-3)] px-[var(--gap-4)] pb-[var(--gap-3)] pt-[max(var(--gap-4),var(--safe-top))]">
          <div className="flex shrink-0 items-baseline gap-2">
            <h1 className="text-lg font-bold tracking-tight">Mind<span className="text-accent">Craft</span></h1>
            <SaveStatus state={save} />
          </div>
          {/* The three controls are one group: same target, same gap, same shape. The two that are not the
              primary action carry the sunken fill so they read as buttons rather than as bare glyphs, and
              the + keeps the accent so there is still exactly one filled control in the row. */}
          <div className="flex shrink-0 items-center gap-[var(--gap-2)]">
          {/* The mark breathes and its aura breathes with it: one 3.6s cycle, transform and opacity only.
              The button clips the aura, so the glow lives inside the disc instead of bleeding onto the sheet. */}
          <button onClick={() => { setAiSetup(false); setTab("ai"); }} aria-label="AI" aria-current={tab === "ai" ? "page" : undefined} className={`relative flex h-[var(--ctl-2)] w-[var(--ctl-2)] shrink-0 items-center justify-center overflow-hidden rounded-full max-md:h-[var(--ctl-3)] max-md:w-[var(--ctl-3)] ${tab === "ai" ? "bg-[rgb(var(--accent)/0.12)]" : "bg-[rgb(var(--sunken))]"}`}>
            <span className="ai-aura" aria-hidden="true" />
            <span className="ai-breathe flex items-center justify-center"><AIMark size={22} animate={false} /></span>
          </button>
          <button onClick={() => setTab("graph")} aria-label="Graph" aria-current={tab === "graph" ? "page" : undefined} className={`flex h-[var(--ctl-2)] w-[var(--ctl-2)] shrink-0 items-center justify-center rounded-full max-md:h-[var(--ctl-3)] max-md:w-[var(--ctl-3)] ${tab === "graph" ? "bg-[rgb(var(--accent)/0.12)] text-accent" : "bg-[rgb(var(--sunken))] text-dim"}`}>
            <GraphIcon size={20} />
          </button>
          <DropdownMenu.Root>
              <DropdownMenu.Trigger asChild>
                <button aria-label="New" className="flex h-[var(--ctl-2)] w-[var(--ctl-2)] shrink-0 items-center justify-center rounded-full bg-accent text-[rgb(var(--on-accent))] active:opacity-90 max-md:h-[var(--ctl-3)] max-md:w-[var(--ctl-3)]">
                  <PlusIcon size={18} />
                </button>
              </DropdownMenu.Trigger>
              <DropdownMenu.Portal>
                <DropdownMenu.Content align="end" sideOffset={6} className="z-50 min-w-[15rem] rounded-xl border border-line bg-panel p-1.5 text-sm shadow-[var(--shadow-island)]">
                  <DropdownMenu.Item onSelect={() => create()} className="cursor-default rounded-lg px-2.5 py-2 outline-none data-[highlighted]:bg-[rgb(var(--sunken))]">New note</DropdownMenu.Item>
                  <DropdownMenu.Item onSelect={() => setBookmarkOpen(true)} className="cursor-default rounded-lg px-2.5 py-2 outline-none data-[highlighted]:bg-[rgb(var(--sunken))]">New bookmark…</DropdownMenu.Item>
                  <DropdownMenu.Item onSelect={newFolder} className="cursor-default rounded-lg px-2.5 py-2 outline-none data-[highlighted]:bg-[rgb(var(--sunken))]">New folder</DropdownMenu.Item>
                  <DropdownMenu.Item onSelect={newTemplate} className="cursor-default rounded-lg px-2.5 py-2 outline-none data-[highlighted]:bg-[rgb(var(--sunken))]">New template</DropdownMenu.Item>
                  {templates.map((t) => (
                    <DropdownMenu.Item key={t.id} onSelect={() => fromTemplate(t)} className="cursor-default truncate rounded-lg px-2.5 py-2 outline-none data-[highlighted]:bg-[rgb(var(--sunken))]">Note from template: {t.title}</DropdownMenu.Item>
                  ))}
                  <DropdownMenu.Separator className="my-1 h-px bg-line" />
                  <DropdownMenu.Item onSelect={openDaily} className="cursor-default rounded-lg px-2.5 py-2 outline-none data-[highlighted]:bg-[rgb(var(--sunken))]">Open today&apos;s daily note</DropdownMenu.Item>
                  <DropdownMenu.Item onSelect={() => fileRef.current?.click()} className="cursor-default rounded-lg px-2.5 py-2 outline-none data-[highlighted]:bg-[rgb(var(--sunken))]">Import backup or .md file</DropdownMenu.Item>
                </DropdownMenu.Content>
              </DropdownMenu.Portal>
            </DropdownMenu.Root>
            </div>
            {spaceName && (
              // The space is the scope of everything under it: the list, the search, the tags and the trash
              // count. So the control that changes it sits at the top of that column, not in Settings.
              <button
                type="button"
                aria-haspopup="menu"
                aria-expanded={spaceMenuAt !== null}
                aria-label={`Space: ${spaceName}`}
                onClick={(e) => setSpaceMenuAt(spaceMenuAt ? null : e.currentTarget)}
                className="mb-[var(--gap-1)] flex h-[var(--ctl-1)] w-full items-center gap-[var(--gap-2)] rounded-lg bg-[rgb(var(--sunken))] px-[var(--gap-3)] text-sm max-md:h-[var(--ctl-2)]"
              >
                <span className="shrink-0 text-xs text-dim">Space</span>
                <span className="min-w-0 flex-1 truncate text-start font-medium" dir="auto">{spaceName}</span>
                <span aria-hidden="true" className="shrink-0 text-dim">▾</span>
              </button>
            )}
            <div className="flex w-full">
            {/* The field takes the text and filters as you type. It is not a button wearing a field's
                clothes: what you type is what you get. The shortcut is a quiet label inside it, and it
                disappears while there is text, because a hint that stays while you type is clutter. */}
            <div className="flex h-[var(--ctl-2)] min-w-0 flex-1 items-center gap-[var(--gap-2)] rounded-lg border border-line px-[var(--gap-3)] max-md:h-[var(--ctl-3)]">
              <SearchIcon size={16} className="shrink-0 text-dim" />
              <input
                id="note-search"
                value={q}
                onChange={(e) => {
                  semanticQuery.current?.abort(); setSemanticResults(null);
                  if (!feelOn.current) { setQ(e.target.value); setTab("notes"); return; }
                  const token = feelStart("search");
                  setQ(e.target.value); setTab("notes");
                  feelEnd(token);
                }}
                onKeyDown={(e) => {
                  if (e.nativeEvent.isComposing || e.nativeEvent.keyCode === 229) return;
                  if (e.key === "Escape") { semanticQuery.current?.abort(); setSemanticResults(null); setQ(""); e.currentTarget.blur(); }
                  if (e.key === "Enter" && !e.repeat) {
                    if (e.currentTarget.value.startsWith(">")) { e.preventDefault(); setQ(""); setPalette(true); }
                    else void searchByMeaning(e.currentTarget.value);
                  }
                }}
                placeholder="Search notes"
                dir="auto"
                aria-label="Search notes"
                className="min-w-0 flex-1 bg-transparent text-sm outline-none"
              />
              {!q && <kbd className="hidden shrink-0 rounded border border-line px-1.5 py-0.5 text-[10px] text-dim md:inline-block">{labelFor("palette.toggle", bindings) ?? "⌘K"}</kbd>}
            </div>
            
          </div>
          <div className="flex h-[var(--ctl-2)] w-full rounded-lg bg-[rgb(var(--sunken))] p-[var(--gap-1)] max-md:h-[var(--ctl-3)]">
              {([
                ["notes", "Notes", <NoteIcon key="i" size={14} />],
                ["bookmarks", "Bookmarks", <BookmarksIcon key="i" size={14} />],
                ["favourites", "Favourites", <StarIcon key="i" size={14} filled />],
              ] as const).map(([id, label, icon]) => (
                <button
                  key={id}
                  onClick={() => { setTab(id); setOpen(false); }}
                  aria-current={tab === id ? "page" : undefined}
                  className={`seg-btn flex min-w-0 flex-1 items-center justify-center gap-1.5 rounded-md px-1 text-xs ${tab === id ? "bg-panel font-medium text-ink" : "text-dim"}`}
                >
                  <span className="shrink-0">{icon}</span>
                  <span className="truncate">{label}</span>
                </button>
              ))}
            </div>
        </div>
        {/* Keyed on the tab, so switching Notes to Bookmarks to Favourites mounts a new pane and the fade
            is the switch. Not keyed on the query: a fade per keystroke would be the app moving under the
            person's hands. */}
        <Pane key={tab}>
          {tab === "bookmarks" ? bookmarksPane : tab === "favourites" ? favouritesPane : <>{q ? resultsPane : <>{tagFilter ? filteredTree : tree()}{tagsPane}</>}</>}
        </Pane>
        <div className="mt-auto flex items-center justify-between border-t border-line px-[var(--gap-4)] py-[var(--gap-1)] text-xs text-dim">
          <button onClick={() => { setTrashOpen(true); setOpen(false); setTab("notes"); }} className="flex h-[var(--ctl-1)] items-center rounded-md px-[var(--gap-2)] active:bg-line max-md:h-[var(--ctl-3)]">Trash ({trashed.length})</button>
          <button onClick={() => setTab("settings")} className="flex h-[var(--ctl-1)] items-center rounded-md px-[var(--gap-2)] active:bg-line max-md:h-[var(--ctl-3)]">Settings</button>
        </div>
      </aside>

      <main className={`${showMain ? "flex" : "hidden"} relative min-h-0 min-w-0 flex-1 flex-col md:mx-auto md:flex md:max-w-[calc(var(--measure)+7rem)] md:overflow-hidden md:rounded-[var(--radius-sheet)] md:bg-panel md:shadow-[var(--shadow-sheet)]`}>
        {/* The note's tab on the sheet's edge: the one colour on the note that is not the accent, and the
            fastest way to see which note this is without reading its meta line. It asks the same reader the
            row dot and the graph node ask, so a note with its own colour shows that colour and a note with
            none shows the folder's. Only a note with neither falls back to the accent, so the edge is never
            blank. */}
        {open && (
          <span
            aria-hidden="true"
            data-edge-tab=""
            className="pointer-events-none absolute start-0 top-0 z-10 h-32 w-1 rounded-ee-full"
            style={{ background: (active ? noteColor(active, prefs.folderHues) : null) ?? "rgb(var(--accent))" }}
          />
        )}
        {tab === "ai" ? (
          <AIPanel key={`${spaceId.current}:${aiSetup}`} space={spaceId.current}
          onInsert={async (note, text, where, seen) => {
            const refusal = assistRefusal(note, seen);
            if (refusal) return { ok: false, reason: refusal };
            try { await recordRevision(note); } catch { return { ok: false, reason: "A version of the note could not be saved, so nothing was applied." }; }
            return applyEdit(note.id, seen, (n) => ({ ...n, content: withAssistText(n.content, text, where) }));
          }} onTags={async (note, tags, seen) => {
            const refusal = assistRefusal(note, seen);
            if (refusal) return { ok: false, reason: refusal };
            try { await recordRevision(note); } catch { return { ok: false, reason: "A version of the note could not be saved, so no tag was added." }; }
            return applyEdit(note.id, seen, (n) => ({ ...n, content: withTags(n.content, tags) }));
          }} onLink={async (note, title, seen) => {
            // The third way an assistant edit reaches a note, and the one that used to go straight to patch():
            // it records a version first and refuses when the note changed under the panel, exactly as
            // inserting text and adding tags do. A link that landed without a version is an AI edit with no
            // way back, which is the thing the rule about before-and-after exists to prevent.
            const refusal = assistRefusal(note, seen);
            if (refusal) return { ok: false, reason: refusal };
            try { await recordRevision(note); } catch { return { ok: false, reason: "A version of the note could not be saved, so no link was added." }; }
            return applyEdit(note.id, seen, (n) => ({ ...n, content: n.content.replace(/\s+$/, "") + `\n\nSee also: [[${title}]]\n` }));
          }} openSetup={aiSetup} indexing={!!semantic.progress} semanticSettings={
            <SemanticSettings semantic={semantic} cfg={cfg} spaceName={spaceName} confirm={(message) => ask({
              title: "Build the semantic index?", message, confirmLabel: "Send and build", focusCancel: true,
            })} />
          } lookupSemantic={semantic.lookup} notes={live} allNotes={notes} cfg={cfg} setCfg={setCfg} activeId={activeId} onBack={() => setTab("notes")} openNote={openNote} onNotice={setToast} createNote={(t, c) => create(t, "", c)}
          onTrashNote={remove}
          createWritten={(t, c) => { create(t, "", c, { writtenBy: "ai" }); }}
          onEnableAI={enableFeature}
          createNoteInPlace={(t, c) => create(t, "", c, { open: false })}
          confirm={(request) => ask(request)} />
        ) : tab === "graph" ? (
          <div className="motion-in flex h-full flex-col">
            <div className="safe-t flex flex-wrap items-center gap-[var(--gap-2)] px-[var(--gap-4)] pb-[var(--gap-1)] pt-[max(var(--gap-4),var(--safe-top))] text-sm">
              {/* The graph is a full screen like Settings and AI, so it leaves the way they do: the same Back
                  control, in the same place, going back to the notes. Before this the only way out was Escape
                  on a keyboard or the Graph button in the sidebar, and on a phone neither is on screen. */}
              <BackButton onClick={() => setTab("notes")} />
              {/* One button, one sheet. The graph is a picture, and six controls across the top of it were
                  the loudest thing on the screen. Everything they held is in the sheet behind this button, in
                  the order a phone reads it: what to show, then how much of it, then how it is drawn. */}
              <div className="flex-1" />
              <button
                onClick={() => setGSettings(true)}
                aria-expanded={gSettings}
                aria-label="Graph controls"
                className="h-[var(--ctl-2)] rounded-lg border border-line bg-panel px-[var(--gap-3)] text-dim"
              >
                Graph
              </button>
            </div>
            {gSettings && (
              <div
                className="motion-in fixed inset-0 z-40 flex items-end bg-black/60 md:items-center md:justify-center"
                onClick={() => setGSettings(false)}
              >
                <div
                  dir="auto"
                  onClick={(e) => e.stopPropagation()}
                  className="max-h-[85vh] w-full overflow-y-auto rounded-t-2xl border border-line bg-panel p-[var(--gap-4)] pb-[max(var(--gap-4),var(--safe-bottom))] text-sm shadow-[var(--shadow-sheet)] md:max-w-lg md:rounded-2xl"
                >
                  <div className="mb-[var(--gap-3)] flex items-center justify-between">
                    <span className="font-medium text-ink">Graph</span>
                    <button onClick={() => setGSettings(false)} className="rounded-lg border border-line px-[var(--gap-3)] py-1 text-dim">Done</button>
                  </div>
                  <div className="grid gap-[var(--gap-2)]">
                    <span className="text-xs uppercase tracking-wide text-dim">What is in the picture</span>
                    <p className="text-xs text-dim">Narrow the graph to one folder, one tag, or the notes that link to nothing.</p>
                    <input value={gq} onChange={(e) => setGq(e.target.value)} placeholder="Filter by title" dir="auto" className="h-[var(--ctl-2)] min-w-0 rounded-lg border border-line bg-panel px-[var(--gap-3)] outline-none" />
                    <div className="flex gap-[var(--gap-2)]">
                      <select value={gFolder} onChange={(e) => setGFolder(e.target.value)} className="h-[var(--ctl-2)] min-w-0 flex-1 rounded-lg border border-line bg-panel px-[var(--gap-2)]">
                        <option value="">All folders</option>
                        {allFolders.map((f) => <option key={f} value={f}>{f}</option>)}
                      </select>
                      <select value={gTag} onChange={(e) => setGTag(e.target.value)} className="h-[var(--ctl-2)] min-w-0 flex-1 rounded-lg border border-line bg-panel px-[var(--gap-2)]">
                        <option value="">All tags</option>
                        {tags.map((t) => <option key={t.tag} value={t.tag}>#{t.tag}</option>)}
                      </select>
                    </div>
                    <button onClick={() => setOrphans(!orphans)} className={`h-[var(--ctl-2)] rounded-lg border border-line px-[var(--gap-3)] ${orphans ? "bg-line text-accent" : "bg-panel text-dim"}`}>No links</button>
                  </div>
                  {/* The local graph: how many links out from the open note to draw. At the size this app
                      allows, the whole picture is a hairball, and the useful question is "what is around this
                      note". 0 keeps the whole notebook. */}
                  <div className="mt-[var(--gap-3)] grid gap-[var(--gap-2)]">
                    <span className="text-xs uppercase tracking-wide text-dim">How much of it</span>
                    <p className="text-xs text-dim">Depth keeps only the notes within that many links of the open one. All keeps the whole notebook.</p>
                    <label className="flex h-[var(--ctl-2)] items-center gap-[var(--gap-2)] rounded-lg border border-line bg-panel px-[var(--gap-2)] text-dim">
                      <span>Depth</span>
                      <input type="range" min={0} max={3} step={1} value={gDepth} onChange={(e) => setGDepth(Number(e.target.value))} aria-label="Graph depth" className="min-w-0 flex-1" />
                      <span className="w-7 text-center tabular-nums text-ink">{gDepth === 0 ? "All" : gDepth}</span>
                    </label>
                  </div>
                  <div className="mt-[var(--gap-3)] grid gap-[var(--gap-2)]">
                    <div className="flex items-baseline justify-between">
                      <span className="text-xs uppercase tracking-wide text-dim">Names and links</span>
                      <button
                        onClick={() => { const next = { ...prefs.graph, arrows: DEFAULT_SETTINGS.graph.arrows, labelZoom: DEFAULT_SETTINGS.graph.labelZoom }; setGraph(next); void commitGraph(next); }}
                        className="text-[11px] text-dim underline"
                        data-testid="graph-reset-names"
                      >Reset</button>
                    </div>
                    <p className="text-xs text-dim">A name has to earn its place: only the hubs are named at first, and more appear as you zoom in. Below the zoom below, nothing is named except the note under your finger.</p>
                <label className="flex items-center gap-[var(--gap-2)]">
                  <span className="w-24 shrink-0 text-dim">Labels below</span>
                  <input
                    type="range"
                    min={20}
                    max={100}
                    step={5}
                    value={prefs.graph.labelZoom}
                    onChange={(e) => setGraph({ ...prefs.graph, labelZoom: Number(e.target.value) })}
                    onPointerUp={(e) => void commitGraph({ ...prefs.graph, labelZoom: Number((e.target as HTMLInputElement).value) })}
                    onKeyUp={(e) => void commitGraph({ ...prefs.graph, labelZoom: Number((e.target as HTMLInputElement).value) })}
                    aria-label="Labels below zoom"
                    title={`Below this zoom no names are drawn. Default ${DEFAULT_SETTINGS.graph.labelZoom}%.`}
                    className="min-w-0 flex-1"
                  />
                  <span className="w-12 shrink-0 text-end tabular-nums text-ink">{prefs.graph.labelZoom}%</span>
                </label>
                <label className="flex items-center gap-[var(--gap-2)]">
                  <input type="checkbox" checked={prefs.graph.arrows} onChange={(e) => { const next = { ...prefs.graph, arrows: e.target.checked }; setGraph(next); void commitGraph(next); }} />
                  <span>Arrows on links</span>
                  <span className="text-xs text-dim">{DEFAULT_SETTINGS.graph.arrows ? "(default: on)" : "(default: off)"}</span>
                </label>
                <div className="mt-[var(--gap-3)] flex items-baseline justify-between">
                  <span className="text-xs uppercase tracking-wide text-dim">How it settles</span>
                  <button
                    onClick={() => { const next = { ...prefs.graph, forces: { ...DEFAULT_SETTINGS.graph.forces }, solver: DEFAULT_SETTINGS.graph.solver }; setGraph(next); void commitGraph(next); }}
                    className="text-[11px] text-dim underline"
                    data-testid="graph-reset-layout"
                  >Reset</button>
                </div>
                <p className="text-xs text-dim">These decide where the notes land, not what they look like. They take effect the next time the layout moves: tap Fit, or drag a note.</p>
                {([
                  ["Repel", "repel", 400, 6000, 100],
                  ["Link distance", "link", 40, 200, 5],
                  ["Centre pull", "centre", 0, 0.02, 0.001],
                ] as const).map(([label, key, min, max, step]) => (
                  <label key={key} className="flex items-center gap-[var(--gap-2)]">
                    <span className="w-24 shrink-0 text-dim">{label}</span>
                    <input
                      type="range"
                      min={min}
                      max={max}
                      step={step}
                      value={prefs.graph.forces[key]}
                      onChange={(e) => setGraph({ ...prefs.graph, forces: { ...prefs.graph.forces, [key]: Number(e.target.value) } })}
                      onPointerUp={(e) => void commitGraph({ ...prefs.graph, forces: { ...prefs.graph.forces, [key]: Number((e.target as HTMLInputElement).value) } })}
                      onKeyUp={(e) => void commitGraph({ ...prefs.graph, forces: { ...prefs.graph.forces, [key]: Number((e.target as HTMLInputElement).value) } })}
                      aria-label={label}
                      className="min-w-0 flex-1"
                    />
                    <span className="w-12 shrink-0 text-end tabular-nums text-ink">{prefs.graph.forces[key]}</span>
                  </label>
                ))}
                <label className="flex items-center gap-[var(--gap-2)]">
                  <span className="w-24 shrink-0 text-dim">Layout</span>
                  <select
                    value={prefs.graph.solver}
                    onChange={(e) => {
                      const next = { ...prefs.graph, solver: e.target.value as Settings["graph"]["solver"] };
                      setGraph(next);
                      void commitGraph(next);
                    }}
                    aria-label="Layout solver"
                    className="h-[var(--ctl-2)] min-w-0 flex-1 rounded-lg border border-line bg-panel px-[var(--gap-2)] text-ink"
                  >
                    <option value="ours">Tuned (the original)</option>
                    <option value="d3">d3 (Obsidian&apos;s arithmetic)</option>
                  </select>
                </label>
                <p className="text-xs text-dim">The layout choice is the same: switch it, then tap Fit to watch the other one build the picture.</p>
                  </div>
                  {/* Colour groups: a rule list, tried in order, first match wins. A colour set on a note by
                      hand still beats every rule, so a group can never overwrite a decision he made himself. */}
                  <div className="mt-[var(--gap-3)] grid gap-[var(--gap-2)]">
                    <span className="text-xs uppercase tracking-wide text-dim">Colour</span>
                    {/* What a node's colour comes from. Three sources, one choice, and the default named in the
                        copy so nobody has to infer it from which button looks pressed. */}
                    <div className="flex gap-1 rounded-lg border border-line bg-panel p-1" role="radiogroup" aria-label="Node colour comes from">
                      {([["note", "Note"], ["folder", "Folder"], ["tag", "Tag"]] as const).map(([value, label]) => (
                        <button
                          key={value}
                          role="radio"
                          aria-checked={prefs.graph.colourBy === value}
                          onClick={() => { const next = { ...prefs.graph, colourBy: value }; setGraph(next); void commitGraph(next); }}
                          className={`h-[var(--ctl-2)] flex-1 rounded-md text-sm ${prefs.graph.colourBy === value ? "bg-line text-ink" : "text-dim"}`}
                        >
                          {label}
                        </button>
                      ))}
                    </div>
                    <p className="text-xs text-dim">
                      {prefs.graph.colourBy === "note"
                        ? "A note's own colour, and the folder's when the note has none. This is the default."
                        : prefs.graph.colourBy === "folder"
                          ? "The folder's colour for every note in it, whatever colour a note carries itself."
                          : "The colour of a note's first tag, from six muted hues, so a tag looks the same everywhere."}
                    </p>
                  </div>
                  <div className="mt-[var(--gap-3)] grid gap-[var(--gap-2)]">
                    <span className="text-xs uppercase tracking-wide text-dim">Colour groups</span>
                    {prefs.graph.groups.length === 0 && (
                      <p className="text-xs text-dim">A rule colours the notes that match it: a tag, or a folder and everything under it. Tried top to bottom, and a colour you set on a note yourself always wins.</p>
                    )}
                    {prefs.graph.groups.map((group, i) => (
                      <div key={i} className="flex items-center gap-[var(--gap-2)]">
                        <select
                          value={group.kind}
                          onChange={(e) => {
                            const next = prefs.graph.groups.map((g, j) => (j === i ? { ...g, kind: e.target.value as "tag" | "folder" } : g));
                            const nextGraph = { ...prefs.graph, groups: next };
                            setGraph(nextGraph);
                            void commitGraph(nextGraph);
                          }}
                          aria-label={`Rule ${i + 1} matches a`}
                          className="h-[var(--ctl-2)] shrink-0 rounded-lg border border-line bg-panel px-[var(--gap-2)]"
                        >
                          <option value="tag">Tag</option>
                          <option value="folder">Folder</option>
                        </select>
                        <input
                          value={group.value}
                          onChange={(e) => {
                            const next = prefs.graph.groups.map((g, j) => (j === i ? { ...g, value: e.target.value } : g));
                            setGraph({ ...prefs.graph, groups: next });
                          }}
                          onBlur={(e) => {
                            const next = prefs.graph.groups.map((g, j) => (j === i ? { ...g, value: e.target.value } : g));
                            void commitGraph({ ...prefs.graph, groups: next });
                          }}
                          placeholder={group.kind === "tag" ? "work" : "Projects"}
                          aria-label={`Rule ${i + 1} value`}
                          dir="auto"
                          className="h-[var(--ctl-2)] min-w-0 flex-1 rounded-lg border border-line bg-panel px-[var(--gap-2)] outline-none"
                        />
                        <input
                          type="range"
                          min={0}
                          max={359}
                          value={group.hue}
                          onChange={(e) => {
                            const next = prefs.graph.groups.map((g, j) => (j === i ? { ...g, hue: Number(e.target.value) } : g));
                            setGraph({ ...prefs.graph, groups: next });
                          }}
                          onPointerUp={(e) => {
                            const next = prefs.graph.groups.map((g, j) => (j === i ? { ...g, hue: Number((e.target as HTMLInputElement).value) } : g));
                            void commitGraph({ ...prefs.graph, groups: next });
                          }}
                          aria-label={`Rule ${i + 1} colour`}
                          className="w-16 shrink-0"
                        />
                        <span className="h-4 w-4 shrink-0 rounded-full" style={{ background: `hsl(${group.hue} 62% 52%)` }} aria-hidden="true" />
                        <button
                          onClick={() => {
                            const nextGraph = { ...prefs.graph, groups: prefs.graph.groups.filter((_, j) => j !== i) };
                            setGraph(nextGraph);
                            void commitGraph(nextGraph);
                          }}
                          aria-label={`Remove rule ${i + 1}`}
                          className="shrink-0 rounded-lg border border-line px-[var(--gap-2)] py-1 text-dim"
                        >
                          ×
                        </button>
                      </div>
                    ))}
                    <button
                      onClick={() => {
                        const nextGraph = { ...prefs.graph, groups: [...prefs.graph.groups, { kind: "tag" as const, value: "", hue: 40 }] };
                        setGraph(nextGraph);
                      }}
                      className="h-[var(--ctl-2)] rounded-lg border border-line px-[var(--gap-3)] text-dim"
                    >
                      Add a rule
                    </button>
                  </div>
                </div>
              </div>
            )}
            {/* `dir="auto"`: the line is English, so a right-to-left page must not reorder its numbers. */}
            <div dir="auto" className="px-4 pb-1 text-xs text-dim">{graphNotes.length} of {live.length} notes · tap to open · drag to move</div>
            {/* The line is always drawn while the graph is open: switched off used to mean nothing on
                screen, which reads as a feature that does not exist. The switch is offered in place. */}
            <div dir="auto" className="px-4 pb-1 text-xs text-dim" data-testid="hidden-line">
              {hiddenOn ? (
                <>
                  {hiddenLine(hidden.pairs.length, hidden.reason)}
                  {hidden.calibratable && calibrating?.state !== "done" && (
                    <div className="mt-1" data-testid="hidden-calibrate">
                      {calibrating?.state === "running" ? (
                        <span>Measuring… {CALIBRATION_PAIRS} pairs on your key, once.</span>
                      ) : (
                        <>
                          <button onClick={() => void runCalibration()} className="text-accent underline" data-testid="hidden-calibrate-run">Measure it now</button>
                          <span> — it measures the line on your own key with {CALIBRATION_PAIRS} short requests to your provider, once, and turns the links on with the number it measured.</span>
                        </>
                      )}
                    </div>
                  )}
                  {/* The number it measured stays on screen after the lines come back: an unmeasured threshold
                      and a measured one must not look the same. */}
                  {calibrating?.state === "done" && <div className="mt-1 text-ink" data-testid="hidden-calibrate-result">{calibrating.note}</div>}
                  {calibrating?.state === "failed" && <div className="mt-1 text-red-400" data-testid="hidden-calibrate-result">{calibrating.note}</div>}
                </>
              ) : (
                <>
                  {HIDDEN_OFF_LINE}{" "}
                  <button onClick={() => enableFeature("hidden")} className="text-accent underline" data-testid="hidden-turn-on">Turn them on</button>
                </>
              )}
            </div>
            <div className="min-h-0 flex-1">
              <GraphWhenReady
                notes={graphNotes}
                activeId={activeId}
                onOpen={openNote}
                depth={gDepth}
                folderHues={prefs.folderHues}
                colourGroups={prefs.graph.groups}
                hiddenEdges={hidden.pairs}
                onHiddenEdge={(a, b) => setHiddenOpen(hidden.pairs.find((p) => pairKey(p.a, p.b) === pairKey(a, b)) ?? null)}
                options={graphOptions}
                arrows={prefs.graph.arrows}
                labelZoom={prefs.graph.labelZoom}
                colourBy={prefs.graph.colourBy}
              />
            </div>
            {hiddenOpen && (
              <HiddenLinkModal pair={hiddenOpen} notes={live} onClose={() => setHiddenOpen(null)} onOpen={(id) => { setHiddenOpen(null); openNote(id); }} />
            )}
          </div>
        ) : tab === "settings" ? settingsPane : trashOpen ? (
          <Trash notes={trashed} onRestore={restoreNote} onEmpty={emptyAll} onClose={() => setTrashOpen(false)} />
        ) : open && active ? (
          <Editor key={active.id} initialMode={openReadId === active.id ? "read" : "edit"} onOpenHeadingTitle={openTitleInRead} pendingHeading={pendingHeading} onHeadingDone={() => setPendingHeading(null)} bindings={bindings} note={active} notes={live} folders={allFolders} history={revs.noteId === active.id ? revs.list : []} onRestoreVersion={restoreVersion}
            onApplyEdit={applyEdit} onChange={(p) => {
              // The keystroke path: what the change costs to apply and paint, which is what "typing is slow" is.
              if (!feelOn.current) { patch(active.id, p); return; }
              const token = feelStart("typing");
              patch(active.id, p);
              feelEnd(token);
            }} onRename={(t) => rename(active.id, t)}
            onRun={runCommand} onReplaceAcross={replaceAcross} bodyRef={bodyEl}
            mode={prefs.editor.mode} onMode={(m) => { void setEditorMode(m); }}
            onToggleFavourite={() => { const out = session.run(toggleFavourite({ noteId: active.id, at: Date.now() })); if (!out.ok) setToast(out.reason); }}
            cfg={cfg} onSetup={() => { setAiSetup(true); setTab("ai"); }} onEnableAI={enableFeature} onCreateNote={(t, c) => create(t, "", c)} onOpenTitle={openTitle} onOpen={openNote} onConfirm={ask} onDelete={() => remove(active.id)} onDuplicate={() => { const out = session.run(duplicateNote({ noteId: active.id, id: uid(), at: Date.now() })); setToast(out.ok ? `Duplicated "${active.title}"` : out.reason); }} onBack={() => setOpen(false)} onAttach={(files, index) => attachTo(active.id, files, index)} onUndo={undoable ? undoLast : undefined} openHistory={historyFor === active.id} />
        ) : (
          <div className="m-auto flex flex-col items-center gap-3 p-8 text-center text-dim">
            <p>Select a note, or create one.</p>
            <button onClick={() => create()} className="rounded-lg bg-accent px-4 py-2.5 font-medium text-black" data-testid="empty-new-note">New note</button>
          </div>
        )}
      </main>
      </div>
      {testCopyNotice(process.env.NEXT_PUBLIC_BASE_PATH) && (
        <div className="test-copy-banner px-4 py-2 text-center text-xs" role="status" data-testid="test-copy-banner">
          {testCopyNotice(process.env.NEXT_PUBLIC_BASE_PATH)!.line}{" "}
          <a href={testCopyNotice(process.env.NEXT_PUBLIC_BASE_PATH)!.href} target="_blank" rel="noreferrer" className="underline">Open the main app</a>
        </div>
      )}
      {vaultOpen && (
        <VaultImport
          onClose={() => setVaultOpen(false)}
          onUndo={undoVaultImport}
          folderPicker={typeof window !== "undefined" && "webkitdirectory" in document.createElement("input") && !/Android|iPhone|iPad/i.test(navigator.userAgent)}
          onZip={(file, signal, onProgress) => runVaultImport(() => zipReader(file), signal, onProgress)}
          onFolder={(files, signal, onProgress) => runVaultImport(() => folderReader(files), signal, onProgress)}
        />
      )}
      {palette && <Palette notes={live} actions={actions} onOpenNote={openNote} onCapture={quickCapture} onClose={() => setPalette(false)} />}
      <ConfirmDialog request={confirmRequest} onAnswer={answerConfirm} />
      {tapDebug && <TapDebug />}
      {tapDebug && <FeelReadout />}
    </div>
  );
}
