"use client";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import Editor from "./Editor";
import Graph from "./Graph";
import AIPanel from "./AIPanel";
import { AIConfig, emptyConfig, loadConfig } from "@/lib/ai";
import { SaveState, Workspace, WORKSPACE_KEY, clearDocs, describeStorageError, readDoc, writeDoc } from "@/lib/store";
import { clearAllStored, migrateLocalStorage } from "@/lib/migrate";
import SaveBanner, { SaveStatus } from "./SaveStatus";
import { Note, WELCOME, LINK_RE, extractLinks, findByTitle, norm, snippet, uid, uniqueTitle, sanitizeNotes, sanitizeFolders, migrateBrand } from "@/lib/notes";
import { tagCounts, hasTag } from "@/lib/tags";
import { runSearch, snippetTerm } from "@/lib/search";
import { Theme, applyTheme, loadTheme } from "@/lib/theme";
import Palette, { PaletteAction } from "./Palette";
import { allFiles, base64ToBlob, clearFiles, loadAllUrls, putFile, restoreFile } from "@/lib/attachments";
import { buildBackup } from "@/lib/backup";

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
  /** The newest snapshot, so a retry re-sends the latest text and not the text of the failed attempt. */
  const latest = useRef<Workspace | null>(null);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      let loaded: Workspace | null = null;
      try {
        const outcome = await migrateLocalStorage();
        if (outcome.status === "failed") setStorageProblem(outcome.error);
        if (outcome.status !== "nothing-to-migrate" && outcome.notes) {
          loaded = { notes: migrateBrand(sanitizeNotes(outcome.notes)), folders: sanitizeFolders(outcome.folders) };
        }
      } catch (err) {
        setStorageProblem(describeStorageError(err));
      }
      if (!loaded) {
        try {
          const doc = await readDoc<Workspace>(WORKSPACE_KEY);
          if (doc) loaded = { notes: migrateBrand(sanitizeNotes(doc.notes)), folders: sanitizeFolders(doc.folders) };
        } catch (err) {
          setStorageProblem(describeStorageError(err));
        }
      }
      if (cancelled) return;
      if (loaded) {
        setNotes(loaded.notes);
        setFolders(loaded.folders);
      } else {
        const now = Date.now();
        setNotes(WELCOME.map((w, i) => ({ ...w, id: uid(), created: now + i, updated: now + i })));
        setFolders(["Projects"]);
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
    if (!ready) return;
    const data: Workspace = { notes, folders };
    latest.current = data;
    const t = setTimeout(() => { void persist(data); }, 250);
    return () => clearTimeout(t);
  }, [notes, folders, ready, persist]);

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
  const allFolders = useMemo(() => Array.from(new Set([...folders, ...notes.map((n) => n.folder).filter(Boolean)])).sort(), [folders, notes]);

  const openNote = useCallback((id: string) => { setActiveId(id); setOpen(true); setTab((t) => (t === "graph" || t === "settings" || t === "ai" ? "notes" : t)); }, []);
  const create = (title?: string, folder = "", content?: string) => {
    const now = Date.now();
    const t = uniqueTitle(notes, title || "Untitled");
    const n: Note = { id: uid(), title: t, folder, content: content ?? `# ${t}\n\n`, created: now, updated: now };
    setNotes((p) => [n, ...p]); openNote(n.id); return n;
  };
  const patch = (id: string, p: Partial<Note>) => setNotes((ns) => ns.map((n) => (n.id === id ? { ...n, ...p, updated: Date.now() } : n)));
  const rename = (id: string, title: string) => {
    const cur = notes.find((n) => n.id === id)!;
    const t = notes.some((n) => n.id !== id && norm(n.title) === norm(title)) ? uniqueTitle(notes, title) : title;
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
  const remove = (id: string) => { setNotes((ns) => ns.filter((n) => n.id !== id)); setOpen(false); setActiveId(null); };
  const openTitle = (t: string) => { const f = findByTitle(notes, t); f ? openNote(f.id) : create(t); };
  const newFolder = () => {
    const name = prompt("Folder name (use / for nested, e.g. Work/Ideas)")?.trim().replace(/^\/+|\/+$/g, "");
    if (name) setFolders((f) => (f.includes(name) ? f : [...f, name]));
  };

  const results = useMemo(() => runSearch(notes, q).slice(0, 50), [q, notes]);
  const tags = useMemo(() => tagCounts(notes), [notes]);
  const tagged = useMemo(() => (tagFilter ? notes.filter((n) => hasTag(n, tagFilter)) : []), [notes, tagFilter]);

  const [gq, setGq] = useState("");
  const [gFolder, setGFolder] = useState("");
  const [gTag, setGTag] = useState("");
  const [orphans, setOrphans] = useState(false);

  const graphNotes = useMemo(() => {
    const linked = new Set<string>();
    for (const n of notes) for (const l of extractLinks(n.content)) { const t = findByTitle(notes, l); if (t) { linked.add(n.id); linked.add(t.id); } }
    return notes.filter((n) => {
      if (gq && !norm(n.title).includes(norm(gq))) return false;
      if (gFolder && !(n.folder === gFolder || n.folder.startsWith(gFolder + "/"))) return false;
      if (gTag && !hasTag(n, gTag)) return false;
      if (orphans && linked.has(n.id)) return false;
      return true;
    });
  }, [notes, gq, gFolder, gTag, orphans]);

  const toggleTheme = () => { const t: Theme = theme === "dark" ? "light" : "dark"; setTheme(t); applyTheme(t); };

  const dayTitle = () => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`; };
  const openDaily = () => {
    const t = dayTitle();
    const found = findByTitle(notes, t);
    if (found) openNote(found.id); else create(t, "Daily", `# ${t}\n\n`);
  };
  const quickCapture = (text: string) => {
    const t = dayTitle();
    const found = findByTitle(notes, t);
    const line = `- ${text}`;
    if (found) patch(found.id, { content: `${found.content.replace(/\s+$/, "")}\n${line}\n` });
    else create(t, "Daily", `# ${t}\n\n${line}\n`);
  };

  useEffect(() => {
    const h = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") { e.preventDefault(); setPalette((p) => !p); }
    };
    window.addEventListener("keydown", h);
    return () => window.removeEventListener("keydown", h);
  }, []);

  const templates = useMemo(() => notes.filter((n) => n.folder === "Templates"), [notes]);
  const fromTemplate = (t: Note) => {
    const title = uniqueTitle(notes, t.title + " " + dayTitle());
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
      const { blob, fileCount, bytes } = await buildBackup(notes, folders);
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
      const d = JSON.parse(await f.text());
      if (!d || (d.app !== "mindcraft" && d.app !== "mdcraft")) throw new Error();
      const packed = Array.isArray(d.files) ? d.files : [];
      let restored = 0;
      for (const rec of packed) {
        try {
          if (!rec || typeof rec.id !== "string" || typeof rec.data !== "string") continue;
          const type = typeof rec.type === "string" ? rec.type : "";
          await restoreFile({ id: rec.id, name: String(rec.name || "file").slice(0, 200), type, blob: base64ToBlob(rec.data, type) });
          restored++;
        } catch { /* one bad file must not lose the rest of the backup */ }
      }
      if (restored) await loadAllUrls();
      const have = new Set(notes.map((n) => n.id));
      const add = sanitizeNotes(d.notes).filter((n) => !have.has(n.id));
      setNotes((p) => [...add, ...p]); setFolders((p) => Array.from(new Set([...p, ...sanitizeFolders(d.folders)])));
      const skipped = packed.length - restored;
      alert(`Imported ${add.length} notes${restored ? ` and ${restored} attached files` : ""}${skipped > 0 ? ` (${skipped} files could not be read)` : ""}`);
    } catch { alert("Could not read that file."); }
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
      {notes.filter((n) => !n.folder).sort((a, b) => a.title.localeCompare(b.title)).map((n) => <NoteRow key={n.id} n={n} />)}
      {allFolders.map((f) => {
        const depth = f.split("/").length - 1;
        const hidden = [...collapsed].some((c) => f.startsWith(c + "/"));
        if (hidden) return null;
        const items = notes.filter((n) => n.folder === f).sort((a, b) => a.title.localeCompare(b.title));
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
      {notes.length === 0 && <p className="p-4 text-sm text-dim">No notes yet. Tap + to write your first one.</p>}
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
      <p className="mb-5 text-sm text-dim">{notes.length} notes · stored only on this device · open source (Apache-2.0)</p>
      <div className="space-y-3">
        <button onClick={() => setPalette(true)} className="w-full rounded-lg bg-panel px-4 py-3 text-start active:bg-line">Command palette (Ctrl/⌘ K)</button>
        <button onClick={toggleTheme} className="w-full rounded-lg bg-panel px-4 py-3 text-start active:bg-line">Switch to {theme === "dark" ? "light" : "dark"} theme</button>
        {installEvt && <button onClick={async () => { installEvt.prompt(); await installEvt.userChoice; setInstallEvt(null); }} className="w-full rounded-lg bg-accent px-4 py-3 font-medium text-black">Install app</button>}
        <p className="rounded-lg bg-panel p-3 text-sm text-dim">To install: Chrome menu ⋮ → <b>Add to Home screen</b> (iPhone Safari: Share → Add to Home Screen).</p>
        <button onClick={exportAll} className="w-full rounded-lg bg-panel px-4 py-3 text-start active:bg-line">Export backup (.json)</button>
        <button onClick={() => fileRef.current?.click()} className="w-full rounded-lg bg-panel px-4 py-3 text-start active:bg-line">Import backup or .md file</button>
        <input ref={fileRef} type="file" accept=".json,.md,.txt" hidden onChange={(e) => { const f = e.target.files?.[0]; if (f) importAll(f); e.target.value = ""; }} />
        <p className="pt-3 text-xs text-dim">Clearing browser data erases your notes. Export a backup now and then. A backup holds your notes, folders and attached files, so restoring it on a new phone brings everything back.</p>
        <button onClick={eraseAll} className="w-full rounded-lg bg-red-950 px-4 py-3 text-start text-red-300 active:bg-red-900">Erase all data on this device</button>
      </div>
    </div>
  );

  if (!ready) return <div className="h-dvh bg-bg" />;

  const showSidebar = (tab === "notes" || tab === "search") && !open;
  const showMain = open || tab === "graph" || tab === "settings" || tab === "ai";
  const tabs: [Tab, string, string][] = [["notes", "Notes", "☰"], ["search", "Search", "⌕"], ["graph", "Graph", "◉"], ["ai", "AI", "✦"], ["settings", "More", "⋯"]];

  return (
    <div className="flex h-dvh flex-col bg-bg text-ink">
      {(save.state === "error" || storageProblem) && (
        <SaveBanner
          message={save.state === "error" ? `Not saved. ${save.error}` : `Storage problem: ${storageProblem}`}
          onRetry={retrySave}
        />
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
          <AIPanel notes={notes} cfg={cfg} setCfg={setCfg} activeId={activeId} openNote={openNote} createNote={(t, c) => create(t, "", c)} />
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
            <div className="px-4 pb-1 text-xs text-dim">{graphNotes.length} of {notes.length} notes · tap to open · drag to move</div>
            <div className="min-h-0 flex-1"><Graph notes={graphNotes} activeId={activeId} onOpen={openNote} /></div>
          </div>
        ) : tab === "settings" ? settings : open && active ? (
          <Editor key={active.id} note={active} notes={notes} folders={allFolders}
            onChange={(p) => patch(active.id, p)} onRename={(t) => rename(active.id, t)}
            cfg={cfg} onSetup={() => setTab("ai")} onOpenTitle={openTitle} onOpen={openNote} onDelete={() => remove(active.id)} onBack={() => setOpen(false)} onAttach={(f) => attachTo(active.id, f)} />
        ) : (
          <div className="m-auto p-8 text-center text-dim">Select a note, or create one.</div>
        )}
      </main>
      </div>
      {palette && <Palette notes={notes} actions={actions} onOpenNote={openNote} onCapture={quickCapture} onClose={() => setPalette(false)} />}
    </div>
  );
}
