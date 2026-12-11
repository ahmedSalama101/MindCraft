/** Importing an Obsidian vault: a .zip (Android: compress the folder in Files) or a folder picked on a
 *  computer, turned into notes, folders and attached files.
 *
 *  What this module promises, because the app promises it:
 *  - Nothing is overwritten and nothing is merged silently. A note whose name is taken gets the suffix the
 *    app's own create command would give it, and the count is reported.
 *  - Attachments go into the same file store the app already uses, and the note's references are rewritten to
 *    the ids they were stored under, so a picture in a note is a picture, not the word "photo.jpg".
 *  - Arabic and any other non-Latin folder and file names are kept exactly as the vault wrote them.
 *  - The archive is never held in memory: entries are read one at a time, and one too large is named and
 *    skipped instead of filling the device.
 *
 *  The pure parts (the plan, the reference rewrite, the title rules) are separate from the reading so a test
 *  can check them without a zip, a store or a DOM.
 */
import { NOTE_CONTENT_LIMIT, norm, uid, uniqueTitle, type Note } from "./notes";

import { scanLinks } from "./links";
import { readZipDirectory, readZipEntry, ZipError, type ZipEntry } from "./zip";

/** One file in the vault, as the plan sees it. */
/** How much room an import may use, decided at the moment it runs.
 *
 *  There is no number of megabytes this app knows better than the device does: a phone's storage is the
 *  device's own business, and a fixed cap either refuses pictures that would have fitted or fills the disk.
 *  So the budget comes from `navigator.storage.estimate()` - what the browser says is left, minus a headroom
 *  the app and the browser keep for themselves - and the import takes whatever fits inside it. Anything that
 *  does not fit is named in the result sheet with its own size, next to the room that was actually there.
 *
 *  When the browser will not say (an older WebView, a denied estimate), the fallback is a fixed 2 GB, which
 *  is generous for a notebook and small enough that a runaway archive cannot fill a phone. Which path ran is
 *  reported, so nobody has to guess which rule applied.
 */
export const VAULT_FALLBACK_BUDGET = 2 * 1024 * 1024 * 1024;
/** The least room kept for the notes, the autosave and the browser itself. */
export const VAULT_MIN_HEADROOM = 200 * 1024 * 1024;
/** And a share of the quota, because a device with a large quota also has large things on it. */
export const VAULT_HEADROOM_SHARE = 0.05;

const MB = 1_048_576;

export type VaultBudget = {
  /** `quota`: the browser said how much room there is. `fallback`: it would not say. */
  source: "quota" | "fallback";
  /** What the browser said was left, when it said. */
  availableBytes?: number;
  headroomBytes: number;
  /** What the files of this import may use in total. */
  budgetBytes: number;
};

export function vaultBudget(storage?: { quota?: number; usage?: number } | null): VaultBudget {
  const quota = storage?.quota;
  const usage = storage?.usage;
  if (typeof quota === "number" && Number.isFinite(quota) && quota > 0 && typeof usage === "number" && Number.isFinite(usage) && usage >= 0) {
    const available = Math.max(0, quota - usage);
    const headroom = Math.max(VAULT_MIN_HEADROOM, Math.round(quota * VAULT_HEADROOM_SHARE));
    return { source: "quota", availableBytes: available, headroomBytes: headroom, budgetBytes: Math.max(0, available - headroom) };
  }
  return { source: "fallback", headroomBytes: 0, budgetBytes: VAULT_FALLBACK_BUDGET };
}

/** A size as a person reads it: "820 MB", "1.6 GB". */
export function sizeLabel(bytes: number): string {
  if (bytes <= 0) return "0 KB";
  if (bytes >= 1024 * MB) return `${(bytes / (1024 * MB)).toFixed(1)} GB`;
  if (bytes >= MB) return `${Math.round(bytes / MB).toLocaleString()} MB`;
  return `${Math.max(1, Math.round(bytes / 1024)).toLocaleString()} KB`;
}

export type VaultEntry = { path: string; size: number; mtime?: number };

export type VaultNotePlan = { path: string; title: string; folder: string; mtime?: number; size: number };
export type VaultFilePlan = { path: string; name: string; size: number };

export type VaultPlan = {
  notes: VaultNotePlan[];
  files: VaultFilePlan[];
  /** `.canvas` files, which this app has no reader for. Counted, never imported as text. */
  canvas: number;
  /** Files inside `.obsidian`, `.trash`, `.git`, `__MACOSX` and any other hidden folder. */
  hidden: number;
  /** Paths that cannot be used, with the reason. */
  skipped: { path: string; reason: string }[];
};

/** A folder name as this app stores it: one segment list, no empty segments, no `..`. Non-Latin letters are
 *  untouched - the vault's Arabic folder names are the point. */
export function cleanVaultFolder(path: string): string {
  const parts = path.replace(/\\/g, "/").split("/").map((s) => s.trim()).filter(Boolean);
  if (parts.some((p) => p === ".." || p === ".")) return "";
  return parts.map((p) => p.replace(/[\u0000-\u001f]/g, " ").slice(0, 120)).join("/");
}

const isHidden = (path: string) => path.split("/").some((seg) => seg.startsWith(".")) || path.startsWith("__MACOSX/");
const isMarkdown = (path: string) => /\.(md|markdown)$/i.test(path);
const baseName = (path: string) => path.split("/").pop() ?? path;
const dirName = (path: string) => path.split("/").slice(0, -1).join("/");
const stem = (name: string) => name.replace(/\.(md|markdown)$/i, "").slice(0, 200);

/** The vault as a plan: what becomes a note, what becomes a file, what is counted and left behind. */
export function planVault(entries: VaultEntry[]): VaultPlan {
  const plan: VaultPlan = { notes: [], files: [], canvas: 0, hidden: 0, skipped: [] };
  for (const e of entries) {
    if (!e.path || e.path.endsWith("/")) continue;
    // A path that climbs out of the folder is refused before it is treated as hidden: `..` starts with a dot,
    // and calling it hidden would leave the person wondering why a note of theirs never arrived.
    if (e.path.split("/").some((seg) => seg === "..")) {
      plan.skipped.push({ path: e.path, reason: "unusable path" });
      continue;
    }
    if (isHidden(e.path)) {
      plan.hidden += 1;
      continue;
    }
    const folder = cleanVaultFolder(dirName(e.path));
    if (folder === "" && dirName(e.path).replace(/[\\/]/g, "").trim() !== "") {
      plan.skipped.push({ path: e.path, reason: "unusable path" });
      continue;
    }
    if (/\.canvas$/i.test(e.path)) {
      plan.canvas += 1;
      continue;
    }
    if (isMarkdown(e.path)) {
      plan.notes.push({ path: e.path, title: stem(baseName(e.path)), folder, mtime: e.mtime, size: e.size });
      continue;
    }
    plan.files.push({ path: e.path, name: baseName(e.path), size: e.size });
  }
  return plan;
}

/** Every folder a note sits in, and each of its parents, so the tree is whole. */
export function foldersOf(notes: { folder: string }[]): string[] {
  const out = new Set<string>();
  for (const n of notes) {
    if (!n.folder) continue;
    const parts = n.folder.split("/");
    for (let i = 1; i <= parts.length; i++) out.add(parts.slice(0, i).join("/"));
  }
  return [...out];
}

const MIME: Record<string, string> = {
  png: "image/png", jpg: "image/jpeg", jpeg: "image/jpeg", gif: "image/gif", webp: "image/webp", avif: "image/avif",
  svg: "image/svg+xml", bmp: "image/bmp", heic: "image/heic", pdf: "application/pdf", mp3: "audio/mpeg",
  m4a: "audio/mp4", wav: "audio/wav", ogg: "audio/ogg", mp4: "video/mp4", mov: "video/quicktime", webm: "video/webm",
  zip: "application/zip", txt: "text/plain", json: "application/json", csv: "text/csv",
};
export function mimeFor(name: string): string {
  const ext = name.split(".").pop()?.toLowerCase() ?? "";
  return MIME[ext] ?? "application/octet-stream";
}

/** A file extension that names a stored attachment rather than a note. `[[photo.jpg]]` is a picture in
 *  Obsidian, while `![[Some note]]` is a note drawn inside another, and the two must not be confused. */
const ATTACHMENT_EXT = /\.(png|jpe?g|gif|webp|avif|svg|bmp|heic|tiff?|pdf|mp3|m4a|wav|ogg|opus|mp4|mov|webm|mkv|zip|docx?|xlsx?|pptx?|csv|epub)$/i;

/** Markdown's own image and link syntax, with the offsets a rewrite needs. `!?` keeps the `!` so an image
 *  stays an image. Absolute web addresses and anything already stored (`attach:`) are left alone. */
const MD_LINK = /(!?)\[([^\]\n]*)\]\(([^)\s]+)\)/g;

export type RefOutcome = {
  content: string;
  /** References rewritten to a stored file. */
  attached: number;
  /** References that name a file the vault did not bring, or one that was skipped. */
  missing: string[];
  /** Wiki links to notes that are not in the notebook after the import. */
  unresolved: string[];
};

/** Rewrites a note's references to the files this import stored, and counts the ones it could not.
 *
 *  `files` maps a lower-cased file name and a lower-cased vault path to the id its bytes landed under.
 *  `titles` is every note title that will exist once the import is done, lower-cased. */
export function rewriteNote(content: string, files: Map<string, string>, titles: Set<string>): RefOutcome {
  const missing: string[] = [];
  const unresolved: string[] = [];
  const splices: { start: number; end: number; text: string }[] = [];
  let attached = 0;

  for (const link of scanLinks(content)) {
    const target = link.target.trim();
    const byPath = files.get(norm(target));
    const byName = files.get(norm(baseName(target)));
    const id = byPath ?? byName;
    if (id) {
      const label = link.alias ?? baseName(target);
      splices.push({ start: link.start, end: link.end, text: link.embed ? `![${label}](attach:${id})` : `[${label}](attach:${id})` });
      attached += 1;
      continue;
    }
    if (ATTACHMENT_EXT.test(target)) {
      if (!missing.includes(target)) missing.push(target);
      continue;
    }
    if (!titles.has(norm(target)) && !unresolved.includes(target)) unresolved.push(target);
  }

  for (const m of content.matchAll(MD_LINK)) {
    const [raw, bang, alt, href] = m;
    if (/^[a-z][a-z0-9+.-]*:/i.test(href) || href.startsWith("#") || href.startsWith("attach:")) continue;
    const name = baseName(href.split("#")[0]);
    const id = files.get(norm(name)) ?? files.get(norm(decodeURIComponent(href)));
    const start = m.index!;
    if (id) {
      splices.push({ start, end: start + raw.length, text: `${bang}[${alt}](attach:${id})` });
      attached += 1;
    } else if (bang) {
      // A picture reference the vault did not bring: named, so the result sheet can say what is not there.
      if (!missing.includes(name)) missing.push(name);
    }
  }

  splices.sort((a, b) => b.start - a.start);
  let out = content;
  for (const s of splices) out = out.slice(0, s.start) + s.text + out.slice(s.end);
  return { content: out, attached, missing, unresolved };
}

/** Where a vault's files come from. The zip reader and the folder picker both answer this, so the import
 *  below is written once. */
export type VaultReader = {
  entries: VaultEntry[];
  read: (path: string) => Promise<Blob>;
};

export async function zipReader(file: Blob): Promise<VaultReader> {
  const entries: ZipEntry[] = await readZipDirectory(file);
  const byPath = new Map(entries.map((e) => [e.name, e] as const));
  return {
    entries: entries.filter((e) => !e.dir).map((e) => ({ path: e.name, size: e.size, mtime: e.mtime })),
    read: async (path: string) => {
      const e = byPath.get(path);
      if (!e) throw new ZipError(`“${path}” is not in the zip.`);
      return readZipEntry(file, e);
    },
  };
}

/** A folder picked on a computer. The browser gives each file a path relative to the folder chosen. */
export function folderReader(files: { path: string; file: File }[]): VaultReader {
  const byPath = new Map(files.map((f) => [f.path, f.file] as const));
  return {
    entries: files.map((f) => ({ path: f.path, size: f.file.size, mtime: f.file.lastModified || undefined })),
    read: async (path: string) => {
      const f = byPath.get(path);
      if (!f) throw new Error(`“${path}” is no longer readable.`);
      return f;
    },
  };
}

export type ImportProgress = {
  phase: "files" | "notes" | "saving";
  done: number;
  total: number;
  current?: string;
};

export type ImportHooks = {
  /** Stores one file's bytes and returns the id they landed under. */
  storeFile: (blob: Blob, name: string, type: string) => Promise<{ id: string }>;
  /** Commits the notes and folders as one undoable step. Returns false when the app refused. */
  commit: (notes: Note[], folders: string[]) => boolean;
  onProgress?: (p: ImportProgress) => void;
  signal?: AbortSignal;
  now?: () => number;
  /** What the browser says about the device's storage, read at the moment the import runs. */
  storage?: { quota?: number; usage?: number } | null;
};

export type VaultResult = {
  notes: number;
  folders: number;
  files: number;
  canvas: number;
  hidden: number;
  /** Notes whose name was taken, and the name they were given instead. */
  renamed: { from: string; to: string }[];
  /** Attachments that were not stored, with the reason. */
  skippedFiles: { path: string; reason: string }[];
  /** Note files that could not be read, or were too large to be a note. */
  skippedNotes: { path: string; reason: string }[];
  /** References to files the vault did not bring. */
  missing: string[];
  /** Wiki links to notes that do not exist after the import. */
  unresolved: string[];
  attachedRefs: number;
  elapsedMs: number;
  cancelled: boolean;
  /** The room this import had, and where that number came from. */
  budget: VaultBudget;
};

/** Runs the import: files first, then the notes that point at them, then one commit.
 *
 *  Files are stored before the notes for the same reason a backup restore does it that way: a note that
 *  points at bytes which are not here yet would show a broken picture, and there is no moment at which that
 *  is true. */
export async function importVault(reader: VaultReader, existing: Note[], hooks: ImportHooks): Promise<VaultResult> {
  const started = (hooks.now ?? Date.now)();
  const plan = planVault(reader.entries);
  const budget = vaultBudget(hooks.storage);
  const result: VaultResult = {
    notes: 0, folders: 0, files: 0, canvas: plan.canvas, hidden: plan.hidden, renamed: [], skippedFiles: [],
    skippedNotes: [], missing: [], unresolved: [], attachedRefs: 0, elapsedMs: 0, cancelled: false, budget,
  };
  const files = new Map<string, string>();
  const stop = () => hooks.signal?.aborted === true;

  // What the files may use, decided from the device's own numbers. The import takes what fits and names what
  // does not, so a full phone ends with the notes and the pictures that fitted rather than a half-written
  // notebook and no room left to do anything about it.
  let used = 0;

  // Files: one at a time, so the phone holds one file's bytes and no more.
  const ordered = [...plan.files].sort((a, b) => a.size - b.size);
  for (let i = 0; i < ordered.length; i++) {
    if (stop()) {
      result.cancelled = true;
      return finish();
    }
    const f = ordered[i];
    hooks.onProgress?.({ phase: "files", done: i, total: ordered.length, current: f.name });
    // Smallest first, so the room that is left buys as many files as it can rather than being spent on the
    // first large one in the archive.
    if (f.size > budget.budgetBytes - used) {
      result.skippedFiles.push({ path: f.path, reason: `needs ${sizeLabel(f.size)}, and ${sizeLabel(Math.max(0, budget.budgetBytes - used))} of room was left for files` });
      continue;
    }
    try {
      const blob = await reader.read(f.path);
      if (blob.size > budget.budgetBytes - used) {
        result.skippedFiles.push({ path: f.path, reason: `needs ${sizeLabel(blob.size)}, and ${sizeLabel(Math.max(0, budget.budgetBytes - used))} of room was left for files` });
        continue;
      }
      const stored = await hooks.storeFile(blob, f.name, mimeFor(f.name));
      files.set(norm(f.name), stored.id);
      files.set(norm(f.path), stored.id);
      used += blob.size;
      result.files += 1;
    } catch (err) {
      result.skippedFiles.push({ path: f.path, reason: err instanceof Error ? err.message : "could not be read" });
    }
  }

  // The titles that will exist, so a wiki link is counted unresolved only when it really is.
  const titles = new Set(existing.map((n) => norm(n.title)));
  const taken: Note[] = [...existing];
  const notes: Note[] = [];
  const now = (hooks.now ?? Date.now)();

  for (let i = 0; i < plan.notes.length; i++) {
    if (stop()) {
      result.cancelled = true;
      return finish();
    }
    const n = plan.notes[i];
    hooks.onProgress?.({ phase: "notes", done: i, total: plan.notes.length, current: n.title });
    let text: string;
    try {
      text = await (await reader.read(n.path)).text();
    } catch (err) {
      result.skippedNotes.push({ path: n.path, reason: err instanceof Error ? err.message : "could not be read" });
      continue;
    }
    if (text.length > NOTE_CONTENT_LIMIT) {
      result.skippedNotes.push({ path: n.path, reason: `longer than the ${NOTE_CONTENT_LIMIT.toLocaleString()} characters a note holds` });
      continue;
    }
    const rewritten = rewriteNote(text, files, titles);
    result.attachedRefs += rewritten.attached;
    for (const m of rewritten.missing) if (!result.missing.includes(m)) result.missing.push(m);
    const title = uniqueTitle(taken, n.title || "Untitled");
    if (title !== (n.title || "Untitled")) result.renamed.push({ from: n.title, to: title });
    const at = n.mtime ?? now;
    const note: Note = { id: uid(), title, folder: n.folder, content: rewritten.content, created: at, updated: at };
    notes.push(note);
    taken.push(note);
    titles.add(norm(title));
  }

  // Unresolved links are counted once the whole notebook is known, because a link may point at a note that
  // comes later in the same import.
  for (const note of notes) {
    for (const link of scanLinks(note.content)) {
      const target = norm(link.target.trim());
      if (ATTACHMENT_EXT.test(target)) continue;
      if (!titles.has(target) && !result.unresolved.includes(link.target.trim())) result.unresolved.push(link.target.trim());
    }
  }

  hooks.onProgress?.({ phase: "saving", done: 0, total: 1 });
  const folders = foldersOf(notes);
  if (notes.length > 0 && !hooks.commit(notes, folders)) {
    result.skippedNotes.push({ path: "*", reason: "the device refused the write" });
    result.notes = 0;
    return finish();
  }
  result.notes = notes.length;
  result.folders = folders.length;
  return finish();

  function finish(): VaultResult {
    result.elapsedMs = Math.max(0, (hooks.now ?? Date.now)() - started);
    return result;
  }
}
