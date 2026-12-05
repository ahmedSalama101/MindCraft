"use client";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import Editor from "./Editor";
import Graph from "./Graph";
import AIPanel from "./AIPanel";
import { AIConfig, emptyConfig, loadConfig } from "@/lib/ai";
import { SaveState, Workspace, WORKSPACE_KEY, clearDocs, describeStorageError, readDoc, updateDoc, writeDoc } from "@/lib/store";
import { clearAllStored, migrateLocalStorage } from "@/lib/migrate";
import SaveBanner, { SaveStatus } from "./SaveStatus";
import { NOTE_CONTENT_LIMIT, Note, WELCOME, LINK_RE, activeNotes, adoptIncoming, extractLinks, findByTitle, norm, snippet, trashedNotes, uid, uniqueTitle, sanitizeNotes, sanitizeFolders, migrateBrand } from "@/lib/notes";
import { EditConflict, editIfUnchanged } from "@/lib/assist";
import { tagCounts, hasTag } from "@/lib/tags";
import { runSearch, snippetTerm } from "@/lib/search";
import { Theme, applyTheme, loadTheme } from "@/lib/theme";
import Palette, { PaletteAction } from "./Palette";
import { allFiles, base64ToBlob, clearFiles, loadAllUrls, putFile, restoreFile } from "@/lib/attachments";
import { BackupError, buildBackup, parseBackup, revisionsForImport } from "@/lib/backup";
import { decideStartup } from "@/lib/startup";
import { Revision, allRevisions, clearRevisions, importRevisions, readRevisions, recordRevision, revisionToNote } from "@/lib/revisions";
import { confirmEmptyTrash, emptyTrashWithHistory, restoreNote as restoreTrashed, softDelete } from "@/lib/trash";
import { UndoEntry, describeDelete, peekUndo, popUndo, pushUndo, undoDelete } from "@/lib/undo";
import Trash from "./Trash";

type Tab = "notes" | "search" | "graph" | "ai" | "settings";
const base = process.env.NEXT_PUBLIC_BASE_PATH || "";

export default function App() {
  const [notes, setNotes] = useState<Note[]>([]);
  const [folders, setFolders] = useState<string[]>([]);
  const [ready, setReady] = useState(false);
  const [tab, setTab] = useState<Tab>("notes");
  const [open, setOpen] = useState(false);
  const [activeId, setActiveId] = useState<string | null>(null);
  const [q, setQ] = useState("");
  const [collapsed, setCollapsed] = useState<Set<string>>(new Set());
  const [installEvt, setInstallEvt] = useState<any>(null);
  const [cfg, setCfg] = useState<AIConfig>(emptyConfig());
  const [tagFilter, setTagFilter] = useState<string | null>(null);
  const [palette, setPalette] = useState(false);
  const [theme, setTheme] = useState<Theme>("dark");
  const fileRef = useRef<HTMLInputElement>(null);
  const [save, setSave] = useState<SaveState>({ state: "idle" });
  const [storageProblem, setStorageProblem] = useState<string | null>(null);
  /** Set when the first read failed. A failed start refuses to write: the store may hold anything, and
   *  writing the seed over it is what turns a storage hiccup into lost notes. */
  const [loadFailed, setLoadFailed] = useState(false);
  /** Session-only undo history. Each entry holds the notes array from before the operation, so undo
   *  puts the notebook back exactly rather than re-deriving what it should have been. */
  const [undoStack, setUndoStack] = useState<UndoEntry[]>([]);
  const [toast, setToast] = useState<string | null>(null);
  const [trashOpen, setTrashOpen] = useState(false);
  const [revs, setRevs] = useState<{ noteId: string; list: Revision[] }>({ noteId: "", list: [] });
  /** The newest snapshot, so a retry re-sends the latest text and not the text of the failed attempt. */
  const latest = useRef<Workspace | null>(null);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      const outcome = await decideStartup({
        migrate: migrateLocalStorage,
        read: () => readDoc<Workspace>(WORKSPACE_KEY),
      });
      if (cancelled) return;
      if (outcome.status === "loaded") {
        setNotes(outcome.notes);
        setFolders(outcome.folders);
      } else if (outcome.status === "empty") {
        const now = Date.now();
        setNotes(WELCOME.map((w, i) => ({ ...w, id: uid(), created: now + i, updated: now + i })));
        setFolders(["Projects"]);
      } else {
        setLoadFailed(true);
        setStorageProblem(outcome.error);
      }
      try {
        setCfg(await loadConfig());
      } catch {
        setCfg(emptyConfig());
      }
      if (cancelled) return;
      setTheme(loadTheme());
      loadAllUrls();
      setReady(true);
      navigator.storage?.persist?.();
      if ("serviceWorker" in navigator) navigator.serviceWorker.register(`${base}/sw.js`).catch(() => {});
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    const h = (e: Event) => { e.preventDefault(); setInstallEvt(e); };
    window.addEventListener("beforeinstallprompt", h);
    return () => window.removeEventListener("beforeinstallprompt", h);
  }, []);

  /** Writes the snapshot and records what actually happened. Resolves only once IndexedDB has
   *  committed, so "Saved" is never shown for a write that failed. */
  const persist = useCallback(async (data: Workspace) => {
    setSave({ state: "saving" });
    try {
      await writeDoc(WORKSPACE_KEY, data);
      setSave({ state: "saved", at: Date.now() });
    } catch (err) {
      setSave({ state: "error", error: describeStorageError(err) });
    }
  }, []);

  useEffect(() => {
    // nothing persists until the first read succeeded or the store was confirmed empty
    if (!ready || loadFailed) return;
    const data: Workspace = { notes, folders };
    latest.current = data;
    const t = setTimeout(() => { void persist(data); }, 250);
    return () => clearTimeout(t);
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

  const active = notes.find((n) => n.id === activeId) || null;
  /** Everything the person can see. Trashed notes stay in `notes` so their rows and content survive,
   *  but they are out of the tree, search, tags and graph until they are restored. */
  const live = useMemo(() => activeNotes(notes), [notes]);
  const trashed = useMemo(() => trashedNotes(notes), [notes]);
  const undoable = peekUndo(undoStack);
  const allFolders = useMemo(() => Array.from(new Set([...folders, ...live.map((n) => n.folder).filter(Boolean)])).sort(), [folders, live]);

  const openNote = (id: string) => {
    const n = notes.find((x) => x.id === id);
    // The note as it stands becomes a version, so whatever this editing session changes can be undone
    // back to it. Recording is per session, not per keystroke; identical snapshots are not repeated.
    if (n && n.deletedAt === undefined) {
      recordRevision(n).then((list) => setRevs({ noteId: n.id, list })).catch((err) => setStorageProblem(describeStorageError(err)));
    }
    setActiveId(id);
    setOpen(true);
    setTrashOpen(false);
    setTab((t) => (t === "graph" || t === "settings" || t === "ai" ? "notes" : t));
  };
  const create = (title?: string, folder = "", content?: string) => {
    const t = uniqueTitle(live, title || "Untitled");
    const n: Note = { id: uid(), title: t, folder, content: content ?? `# ${t}\n\n`, created: 0, updated: 0 };
    // The clock is read inside the updater, not while rendering, so a re-render never invents a new time.
    setNotes((p) => { const now = Date.now(); return [{ ...n, created: now, updated: now }, ...p]; });
    openNote(n.id); return n;
  };
  const patch = (id: string, p: Partial<Note>) => setNotes((ns) => ns.map((n) => (n.id === id ? { ...n, ...p, updated: Date.now() } : n)));
  const rename = (id: string, title: string) => {
    const cur = notes.find((n) => n.id === id)!;
    const t = live.some((n) => n.id !== id && norm(n.title) === norm(title)) ? uniqueTitle(live, title) : title;
    const oldN = norm(cur.title);
    setNotes((ns) => ns.map((n) => {
      if (n.id === id) {
        const content = n.content.replace(/^#\s+(.+)$/m, (m, h: string) => (norm(h.trim()) === oldN ? "# " + t : m));
        return { ...n, title: t, content, updated: Date.now() };
      }
      const c = n.content.replace(LINK_RE, (m, target: string, alias?: string) => (norm(target) === oldN ? `[[${t}${alias ? "|" + alias : ""}]]` : m));
      return c === n.content ? n : { ...n, content: c, updated: Date.now() };
    }));
  };
  /** Delete moves the note to the trash. The row, its content, its folder and everything derived from
   *  the text stay exactly as they were, so this is reversible from the trash and from Undo. */
  const remove = (id: string) => {
    const n = notes.find((x) => x.id === id);
    if (!n) return;
    // The note as it was at the moment of deletion becomes a version, so a deleted note is not left
    // with only its older history.
    recordRevision(n).catch((err) => setStorageProblem(describeStorageError(err)));
    setUndoStack((s) => pushUndo(s, { id, title: n.title, at: Date.now() }));
    setNotes((ns) => softDelete(ns, id));
    setOpen(false);
    setActiveId(null);
    setToast(`Moved "${n.title}" to Trash`);
  };
  /** Undo touches the one note it names. Anything done since the delete, on any note, stays. */
  const undoLast = () => {
    const { entry, rest } = popUndo(undoStack);
    if (!entry) return;
    const outcome = undoDelete(notes, entry);
    setUndoStack(rest);
    if (!outcome.restored) { setToast(`"${entry.title}" is no longer in the trash`); return; }
    setNotes(outcome.notes);
    setToast(`Undid ${describeDelete(entry.title)}`);
  };
  const restoreNote = (id: string) => {
    const outcome = restoreTrashed(notes, id);
    setNotes(outcome.notes);
    setToast(outcome.renamed ? `Note restored as "${outcome.title}" because another note has that title` : "Note restored");
  };
  /** The only path that removes rows in bulk, and it asks twice. */
  const emptyAll = async () => {
    if (!confirmEmptyTrash(trashed.length, (q) => confirm(q))) return;
    // the rows reach disk before any history is touched, and the toast reports what committed
    const outcome = await emptyTrashWithHistory(
      notes,
      async (remaining) => {
        await writeDoc(WORKSPACE_KEY, { notes: remaining, folders });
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
  const restoreVersion = (at: number) => {
    const cur = notes.find((n) => n.id === activeId);
    if (!cur || revs.noteId !== cur.id) return;
    const rev = revs.list.find((r) => r.at === at);
    if (!rev) return;
    // The state being replaced is itself a version, so restoring is not a one-way door.
    recordRevision(cur).then((list) => setRevs({ noteId: cur.id, list })).catch((err) => setStorageProblem(describeStorageError(err)));
    setNotes((ns) => ns.map((n) => (n.id === cur.id ? revisionToNote(n, rev) : n)));
    setToast("Version restored");
  };
  /** Writes an edit only if the stored note is still the revision the caller saw. The comparison and the
   *  write happen inside one transaction, so a change that lands while a version is being written is
   *  refused here instead of being overwritten. */
  const applyEdit = useCallback(async (id: string, expectedUpdated: number, change: (n: Note) => Note) => {
    try {
      const next = await updateDoc<Workspace>(WORKSPACE_KEY, (cur) =>
        editIfUnchanged(cur ?? { notes, folders }, id, expectedUpdated, change),
      );
      setNotes(next.notes);
      setSave({ state: "saved", at: Date.now() });
      return { ok: true as const };
    } catch (err) {
      if (err instanceof EditConflict) return { ok: false as const, reason: err.message };
      setStorageProblem(describeStorageError(err));
      return { ok: false as const, reason: "The change could not be saved, so nothing was applied." };
    }
  }, [notes, folders]);

  const openTitle = (t: string) => { const f = findByTitle(live, t); f ? openNote(f.id) : create(t); };
  const newFolder = () => {
    const name = prompt("Folder name (use / for nested, e.g. Work/Ideas)")?.trim().replace(/^\/+|\/+$/g, "");
    if (name) setFolders((f) => (f.includes(name) ? f : [...f, name]));
  };

  const results = useMemo(() => runSearch(live, q).slice(0, 50), [q, live]);
  const tags = useMemo(() => tagCounts(live), [live]);
  const tagged = useMemo(() => (tagFilter ? live.filter((n) => hasTag(n, tagFilter)) : []), [live, tagFilter]);

  const [gq, setGq] = useState("");
  const [gFolder, setGFolder] = useState("");
  const [gTag, setGTag] = useState("");
  const [orphans, setOrphans] = useState(false);

  const graphNotes = useMemo(() => {
    const linked = new Set<string>();
    for (const n of live) for (const l of extractLinks(n.content)) { const t = findByTitle(live, l); if (t) { linked.add(n.id); linked.add(t.id); } }
    return live.filter((n) => {
      if (gq && !norm(n.title).includes(norm(gq))) return false;
      if (gFolder && !(n.folder === gFolder || n.folder.startsWith(gFolder + "/"))) return false;
      if (gTag && !hasTag(n, gTag)) return false;
      if (orphans && linked.has(n.id)) return false;
      return true;
    });
  }, [live, gq, gFolder, gTag, orphans]);

  const toggleTheme = () => { const t: Theme = theme === "dark" ? "light" : "dark"; setTheme(t); applyTheme(t); };

  const dayTitle = () => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`; };
  const openDaily = () => {
    const t = dayTitle();
    const found = findByTitle(live, t);
    if (found) openNote(found.id); else create(t, "Daily", `# ${t}\n\n`);
  };
  const quickCapture = (text: string) => {
    const t = dayTitle();
    const found = findByTitle(live, t);
    const line = `- ${text}`;
    if (found) patch(found.id, { content: `${found.content.replace(/\s+$/, "")}\n${line}\n` });
    else create(t, "Daily", `# ${t}\n\n${line}\n`);
  };

  useEffect(() => {
    if (!activeId) return;
    let cancelled = false;
    readRevisions(activeId)
      .then((list) => { if (!cancelled) setRevs({ noteId: activeId, list }); })
      .catch(() => { if (!cancelled) setRevs({ noteId: activeId, list: [] }); });
    return () => { cancelled = true; };
  }, [activeId]);

  // Undo is app-level, and it deliberately steps aside while the person is typing in a field: there,
  // Ctrl/⌘+Z belongs to the browser's own text undo, which knows the caret and the selection.
  useEffect(() => {
    const h = (e: KeyboardEvent) => {
      if (!(e.metaKey || e.ctrlKey) || e.shiftKey || e.key.toLowerCase() !== "z") return;
      const el = e.target as HTMLElement | null;
      if (el && (el.tagName === "INPUT" || el.tagName === "TEXTAREA" || el.isContentEditable)) return;
      if (!undoStack.length) return;
      e.preventDefault();
      undoLast();
    };
    window.addEventListener("keydown", h);
    return () => window.removeEventListener("keydown", h);
  });

  useEffect(() => {
    if (!toast) return;
    const t = setTimeout(() => setToast(null), 8000);
    return () => clearTimeout(t);
  }, [toast]);

  useEffect(() => {
    const h = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") { e.preventDefault(); setPalette((p) => !p); }
    };
    window.addEventListener("keydown", h);
    return () => window.removeEventListener("keydown", h);
  }, []);

  const templates = useMemo(() => live.filter((n) => n.folder === "Templates"), [live]);
  const fromTemplate = (t: Note) => {
    const title = uniqueTitle(live, t.title + " " + dayTitle());
    create(title, "", t.content.replace(/^#\s+.*$/m, "# " + title));
  };
  const newTemplate = () => {
    const name = uniqueTitle(notes, "New template");
    if (!folders.includes("Templates")) setFolders((f) => [...f, "Templates"]);
    create(name, "Templates", "## When to use\n\n\n## Sections\n\n- \n");
  };

  const actions: PaletteAction[] = [
    { id: "new", label: "New note", hint: "note", run: () => create() },
    { id: "folder", label: "New folder", run: newFolder },
    { id: "today", label: "Open today's daily note", hint: dayTitle(), run: openDaily },
    { id: "theme", label: `Switch to ${theme === "dark" ? "light" : "dark"} theme`, run: toggleTheme },
    { id: "tplnew", label: "New template", hint: "Templates", run: newTemplate },
    ...templates.map((t) => ({ id: "tpl:" + t.id, label: "New note from template: " + t.title, hint: "template", run: () => fromTemplate(t) })),
    { id: "search", label: "Search notes", run: () => { setTab("search"); setOpen(false); } },
    { id: "graph", label: "Open graph", run: () => { setTab("graph"); setOpen(false); } },
    { id: "ai", label: "Open AI", run: () => { setTab("ai"); setOpen(false); } },
    { id: "more", label: "Settings, backup and import", run: () => { setTab("settings"); setOpen(false); } },
    { id: "export", label: "Export backup (.json)", run: exportAll },
    { id: "import", label: "Import backup or .md file", run: () => fileRef.current?.click() },
    { id: "trash", label: `Trash (${trashed.length})`, hint: "deleted notes", run: () => { setTrashOpen(true); setOpen(false); setTab("notes"); } },
  ];

  const attachTo = async (id: string, f: File) => {
    const a = await putFile(f);
    const isImg = (f.type || "").startsWith("image/");
    const ref = "attach:" + a.id;
    const md = isImg ? "\n![](" + ref + ")\n" : "\n[" + a.name.replace(/[\[\]]/g, "") + "](" + ref + ")\n";
    setNotes((ns) => ns.map((n) => (n.id === id ? { ...n, content: n.content.replace(/\s+$/, "") + md, updated: Date.now() } : n)));
  };

  async function exportAll() {
    try {
      const stored = await allFiles();
      const total = stored.reduce((n, f) => n + f.size, 0);
      const approx = Math.round((total * 1.34) / 1_048_576);
      if (total > 50 * 1_048_576 && !confirm(`Your attachments add up to ${(total / 1_048_576).toFixed(1)} MB, so the backup will be about ${approx} MB and may take a while to write on a phone. Include the attachments anyway?`)) return;
      const { blob, fileCount, bytes } = await buildBackup(notes, folders, await allRevisions(notes.map((n) => n.id)));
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
    try {
      if (f.name.endsWith(".md") || f.name.endsWith(".txt")) {
        const text = await f.text();
        create(f.name.replace(/\.(md|txt)$/, "").slice(0, 200), "", text.slice(0, 2_000_000));
        return;
      }
      if (f.size > 300_000_000) { alert(`That file is ${(f.size / 1_048_576).toFixed(0)} MB, too large to open on a phone.`); return; }
      const parsed = parseBackup(await f.text());
      let restored = 0;
      let keptSeparately = 0;
      for (const rec of parsed.files) {
        try {
          const done = await restoreFile({ id: rec.id, name: rec.name, type: rec.type, blob: base64ToBlob(rec.data, rec.type) });
          if (done.keptSeparately) keptSeparately++;
          else restored++;
        } catch { /* one bad file must not lose the rest of the backup */ }
      }
      if (restored) await loadAllUrls();
      const { added: add, keptBoth, keptFileCopies, restored: backFromTrash, alreadyImported, repeatedInFile } = adoptIncoming(notes, parsed.notes, Date.now());
      // a version log belongs to a note this import actually brought in. A file cannot rewrite the
      // history of a note it never imported.
      const ownRevisions = revisionsForImport(parsed.revisions, add.map((n) => n.id));
      if (Object.keys(ownRevisions).length) await importRevisions(ownRevisions).catch(() => 0);
      const back = new Map(backFromTrash.map((n) => [n.id, n]));
      setNotes((p) => [...add, ...p.map((n) => back.get(n.id) ?? n)]); setFolders((p) => Array.from(new Set([...p, ...parsed.folders])));
      const skipped = parsed.skippedFiles + (parsed.files.length - restored - keptSeparately);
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
      alert(`Imported ${nNote(add.length)}${alreadyText}${restored ? ` and ${nFile(restored)} attached` : ""}${skipped > 0 ? ` (${nFile(skipped)} could not be read)` : ""}${skippedNotes}${repeatText}${dupText}${trashText}${bothNotes}${backText}${kept}`);
    } catch (e) { alert(e instanceof BackupError ? e.message : "Could not read that file."); }
  };

  const eraseAll = async () => {
    if (!confirm("Erase ALL notes, folders and the saved AI key from this device? This cannot be undone.")) return;
    try { await clearAllStored(); } catch { /* ignore */ }
    try { await clearDocs(); } catch { /* ignore */ }
    try { Object.keys(localStorage).filter((k) => k.startsWith("mindcraft:") || k.startsWith("mdcraft:")).forEach((k) => localStorage.removeItem(k)); sessionStorage.clear(); } catch { /* ignore */ }
    try { await clearFiles(); } catch { /* ignore */ }
    try { for (const k of await caches.keys()) await caches.delete(k); for (const r of await navigator.serviceWorker.getRegistrations()) await r.unregister(); } catch { /* ignore */ }
    location.reload();
  };

  const NoteRow = ({ n }: { n: Note }) => (
    <button onClick={() => openNote(n.id)} className={`block w-full truncate rounded-md px-3 py-2.5 text-start text-[15px] active:bg-line ${n.id === activeId && open ? "bg-line text-accent" : ""}`} dir="auto">{n.title}</button>
  );

  const tree = (
    <div className="flex-1 overflow-auto px-2 pb-4">
      {live.filter((n) => !n.folder).sort((a, b) => a.title.localeCompare(b.title)).map((n) => <NoteRow key={n.id} n={n} />)}
      {allFolders.map((f) => {
        const depth = f.split("/").length - 1;
        const hidden = [...collapsed].some((c) => f.startsWith(c + "/"));
        if (hidden) return null;
        const items = live.filter((n) => n.folder === f).sort((a, b) => a.title.localeCompare(b.title));
        const isC = collapsed.has(f);
        return (
          <div key={f} style={{ paddingInlineStart: depth * 12 }}>
            <div className="flex items-center">
              <button onClick={() => setCollapsed((s) => { const x = new Set(s); isC ? x.delete(f) : x.add(f); return x; })} className="flex-1 truncate rounded-md px-3 py-2.5 text-start text-[15px] font-medium text-dim active:bg-line">{isC ? "▸" : "▾"} {f.split("/").pop()} <span className="text-xs">({items.length})</span></button>
              <button aria-label={`New note in ${f}`} onClick={() => create(undefined, f)} className="rounded-md px-3 py-2 text-dim active:bg-line">+</button>
            </div>
            {!isC && items.map((n) => <NoteRow key={n.id} n={n} />)}
          </div>
        );
      })}
      {live.length === 0 && <p className="p-4 text-sm text-dim">No notes yet. Tap + to write your first one.</p>}
      {trashed.length > 0 && (
        <button onClick={() => { setTrashOpen(true); setOpen(false); }} className="mt-2 w-full rounded-md px-3 py-2 text-start text-xs text-dim active:bg-line">Trash ({trashed.length})</button>
      )}
    </div>
  );

  const tagsPane = tags.length > 0 && (
    <div className="border-t border-line px-2 py-2">
      <div className="flex items-center justify-between px-2 pb-1">
        <span className="text-xs uppercase tracking-wide text-dim">Tags</span>
        {tagFilter && <button onClick={() => setTagFilter(null)} className="text-xs text-accent">clear</button>}
      </div>
      <div className="flex flex-wrap gap-1 px-1">
        {tags.slice(0, 24).map((t) => (
          <button key={t.tag} onClick={() => setTagFilter(t.tag === tagFilter ? null : t.tag)} className={`rounded-full px-2.5 py-1 text-xs ${t.tag === tagFilter ? "bg-accent text-black" : "bg-panel text-dim"}`}>#{t.tag} <span className="opacity-60">{t.count}</span></button>
        ))}
      </div>
    </div>
  );

  const filteredTree = tagFilter ? (
    <div className="flex-1 overflow-auto px-2 pb-4">
      <p className="px-3 py-2 text-xs text-dim">{tagged.length} note{tagged.length === 1 ? "" : "s"} tagged #{tagFilter}</p>
      {tagged.map((n) => <NoteRow key={n.id} n={n} />)}
      {tagged.length === 0 && <p className="p-4 text-sm text-dim">No notes with that tag.</p>}
    </div>
  ) : tree;

  const searchPane = (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="px-3 pb-2"><input autoFocus value={q} onChange={(e) => setQ(e.target.value)} placeholder='Search notes, or tag:work path:Work/Ideas "exact phrase"' dir="auto" className="w-full rounded-lg bg-panel px-3 py-3 outline-none" /></div>
      <div className="flex-1 overflow-auto px-2 pb-4">
        {q && results.length === 0 && <p className="p-4 text-sm text-dim">Nothing found.</p>}
        {results.map((n) => (
          <button key={n.id} onClick={() => openNote(n.id)} className="block w-full rounded-md px-3 py-2.5 text-start active:bg-line" dir="auto">
            <div className="text-[15px]">{n.title}</div>
            <div className="truncate text-xs text-dim">{snippetTerm(q) ? snippet(n.content, snippetTerm(q)) : (n.folder || "no folder")}</div>
          </button>
        ))}
      </div>
    </div>
  );

  const settings = (
    <div className="safe-t flex-1 overflow-auto p-5">
      <h2 className="mb-1 text-xl font-semibold">MindCraft</h2>
      <p className="mb-5 text-sm text-dim">{live.length} notes · stored only on this device · open source (Apache-2.0)</p>
      <div className="space-y-3">
        <button onClick={() => setPalette(true)} className="w-full rounded-lg bg-panel px-4 py-3 text-start active:bg-line">Command palette (Ctrl/⌘ K)</button>
        <button onClick={toggleTheme} className="w-full rounded-lg bg-panel px-4 py-3 text-start active:bg-line">Switch to {theme === "dark" ? "light" : "dark"} theme</button>
        {installEvt && <button onClick={async () => { installEvt.prompt(); await installEvt.userChoice; setInstallEvt(null); }} className="w-full rounded-lg bg-accent px-4 py-3 font-medium text-black">Install app</button>}
        <p className="rounded-lg bg-panel p-3 text-sm text-dim">To install: Chrome menu ⋮ → <b>Add to Home screen</b> (iPhone Safari: Share → Add to Home Screen).</p>
        <button onClick={() => { setTrashOpen(true); setOpen(false); setTab("notes"); }} className="w-full rounded-lg bg-panel px-4 py-3 text-start active:bg-line">Trash ({trashed.length})</button>
        <button onClick={exportAll} className="w-full rounded-lg bg-panel px-4 py-3 text-start active:bg-line">Export backup (.json)</button>
        <button onClick={() => fileRef.current?.click()} className="w-full rounded-lg bg-panel px-4 py-3 text-start active:bg-line">Import backup or .md file</button>
        <input ref={fileRef} type="file" accept=".json,.md,.txt" hidden onChange={(e) => { const f = e.target.files?.[0]; if (f) importAll(f); e.target.value = ""; }} />
        <p className="pt-3 text-xs text-dim">Clearing browser data erases your notes. Export a backup now and then. A backup holds your notes, folders and attached files, so restoring it on a new phone brings everything back.</p>
        <button onClick={eraseAll} className="w-full rounded-lg bg-red-950 px-4 py-3 text-start text-red-300 active:bg-red-900">Erase all data on this device</button>
      </div>
    </div>
  );

  if (!ready) return <div className="h-dvh bg-bg" />;

  const showSidebar = (tab === "notes" || tab === "search") && !open && !trashOpen;
  const showMain = open || trashOpen || tab === "graph" || tab === "settings" || tab === "ai";
  const tabs: [Tab, string, string][] = [["notes", "Notes", "☰"], ["search", "Search", "⌕"], ["graph", "Graph", "◉"], ["ai", "AI", "✦"], ["settings", "More", "⋯"]];

  return (
    <div className="flex h-dvh flex-col bg-bg text-ink">
      {(save.state === "error" || storageProblem) && (
        <SaveBanner
          message={save.state === "error" ? `Not saved. ${save.error}` : `Storage problem: ${storageProblem}`}
          onRetry={retrySave}
        />
      )}
      {toast && (
        <div className="flex items-center gap-2 border-b border-line bg-panel px-3 py-2 text-sm">
          <span className="min-w-0 flex-1 truncate" dir="auto">{toast}</span>
          {undoable && <button onClick={undoLast} className="shrink-0 rounded-md bg-line px-3 py-1.5 font-medium text-accent">Undo</button>}
          <button onClick={() => setToast(null)} aria-label="Dismiss" className="shrink-0 px-2 text-dim">✕</button>
        </div>
      )}
      <div className="flex min-h-0 flex-1 flex-col md:flex-row">
      <nav className="safe-b order-last flex border-t border-line bg-panel md:order-first md:w-16 md:flex-col md:border-r md:border-t-0">
        {tabs.map(([t, label, icon]) => (
          <button key={t} onClick={() => { setTab(t); if (t === "notes" || t === "search") setOpen(false); }} className={`flex flex-1 flex-col items-center gap-0.5 py-2.5 text-xs md:flex-none md:py-4 ${tab === t ? "text-accent" : "text-dim"}`}>
            <span className="text-lg leading-none">{icon}</span>{label}
          </button>
        ))}
      </nav>

      <aside className={`${showSidebar ? "flex" : "hidden"} min-h-0 flex-1 flex-col md:flex md:w-72 md:flex-none md:border-r md:border-line ${tab === "graph" || tab === "settings" ? "md:flex" : ""}`}>
        <div className="safe-t flex items-center justify-between px-4 pb-2 pt-4">
          <div className="flex items-baseline gap-2">
            <h1 className="text-lg font-bold tracking-tight">Mind<span className="text-accent">Craft</span></h1>
            <SaveStatus state={save} />
          </div>
          <div className="flex gap-1">
            <button onClick={() => setPalette(true)} aria-label="Command palette" className="rounded-md bg-panel px-3 py-2 text-sm active:bg-line">⌘K</button>
            <button onClick={newFolder} aria-label="New folder" className="rounded-md bg-panel px-3 py-2 text-sm active:bg-line">+ Folder</button>
            <button onClick={() => create()} aria-label="New note" className="rounded-md bg-accent px-3 py-2 text-sm font-medium text-black">+ Note</button>
          </div>
        </div>
        {tab === "search" ? searchPane : <div className="flex min-h-0 flex-1 flex-col">{filteredTree}{tagsPane}</div>}
      </aside>

      <main className={`${showMain ? "flex" : "hidden"} min-h-0 min-w-0 flex-1 flex-col md:flex`}>
        {tab === "ai" ? (
          <AIPanel notes={live} cfg={cfg} setCfg={setCfg} activeId={activeId} openNote={openNote} createNote={(t, c) => create(t, "", c)} />
        ) : tab === "graph" ? (
          <div className="flex h-full flex-col">
            <div className="safe-t flex flex-wrap items-center gap-2 px-3 pb-1 pt-3 text-sm">
              <input value={gq} onChange={(e) => setGq(e.target.value)} placeholder="Filter by title" dir="auto" className="min-w-0 flex-1 rounded-md bg-panel px-2 py-1.5 outline-none" />
              <select value={gFolder} onChange={(e) => setGFolder(e.target.value)} className="rounded-md bg-panel px-2 py-1.5">
                <option value="">All folders</option>
                {allFolders.map((f) => <option key={f} value={f}>{f}</option>)}
              </select>
              <select value={gTag} onChange={(e) => setGTag(e.target.value)} className="rounded-md bg-panel px-2 py-1.5">
                <option value="">All tags</option>
                {tags.map((t) => <option key={t.tag} value={t.tag}>#{t.tag}</option>)}
              </select>
              <button onClick={() => setOrphans(!orphans)} className={`rounded-md px-2 py-1.5 ${orphans ? "bg-line text-accent" : "bg-panel text-dim"}`}>No links</button>
            </div>
            <div className="px-4 pb-1 text-xs text-dim">{graphNotes.length} of {live.length} notes · tap to open · drag to move</div>
            <div className="min-h-0 flex-1"><Graph notes={graphNotes} activeId={activeId} onOpen={openNote} /></div>
          </div>
        ) : tab === "settings" ? settings : trashOpen ? (
          <Trash notes={trashed} onRestore={restoreNote} onEmpty={emptyAll} onClose={() => setTrashOpen(false)} />
        ) : open && active ? (
          <Editor key={active.id} note={active} notes={live} folders={allFolders} history={revs.noteId === active.id ? revs.list : []} onRestoreVersion={restoreVersion}
            onApplyEdit={applyEdit} onChange={(p) => patch(active.id, p)} onRename={(t) => rename(active.id, t)}
            cfg={cfg} onSetup={() => setTab("ai")} onOpenTitle={openTitle} onOpen={openNote} onDelete={() => remove(active.id)} onBack={() => setOpen(false)} onAttach={(f) => attachTo(active.id, f)} />
        ) : (
          <div className="m-auto p-8 text-center text-dim">Select a note, or create one.</div>
        )}
      </main>
      </div>
      {palette && <Palette notes={live} actions={actions} onOpenNote={openNote} onCapture={quickCapture} onClose={() => setPalette(false)} />}
    </div>
  );
}
