export type Note = { id: string; title: string; folder: string; content: string; created: number; updated: number; deletedAt?: number; importedFrom?: string; importedHash?: string };

/** A note in the trash keeps its row and its content; only this stamp marks it. Notes written before
 *  the trash existed simply have no `deletedAt`, which reads as "not deleted". */
export const isDeleted = (n: Note) => n.deletedAt !== undefined;
export const activeNotes = (notes: Note[]) => notes.filter((n) => n.deletedAt === undefined);
export const trashedNotes = (notes: Note[]) => notes.filter((n) => n.deletedAt !== undefined).sort((a, b) => (b.deletedAt ?? 0) - (a.deletedAt ?? 0));

export const LINK_RE = /\[\[([^\]|#\n]+)(?:#[^\]|\n]*)?(?:\|([^\]\n]+))?\]\]/g;

export const uid = () => Math.random().toString(36).slice(2, 10) + Date.now().toString(36).slice(-4);
export const norm = (s: string) => s.trim().toLowerCase();

export function extractLinks(content: string): string[] {
  const out: string[] = [];
  for (const m of content.matchAll(LINK_RE)) out.push(m[1].trim());
  return out;
}

export function findByTitle(notes: Note[], title: string) {
  const t = norm(title);
  return notes.find((n) => norm(n.title) === t);
}

export function backlinks(notes: Note[], note: Note) {
  const t = norm(note.title);
  return notes.filter((n) => n.id !== note.id && extractLinks(n.content).some((l) => norm(l) === t));
}

export function uniqueTitle(notes: Note[], base: string) {
  let t = base, i = 2;
  while (findByTitle(notes, t)) t = `${base} ${i++}`;
  return t;
}

const DEFAULT_TITLE = /^Untitled(?: \d+)?$/;

/** A brand-new note is stored as "Untitled" (or "Untitled 2") with the heading seeded from that title. That
 *  name is a placeholder, not something the user wrote: the editor opens with an empty field so typing a
 *  title replaces it instead of appending to it, and blurring an empty field keeps the stored name. */
export function editableTitle(title: string, content: string): string {
  return DEFAULT_TITLE.test(title) && content === `# ${title}\n\n` ? "" : title;
}

export function snippet(content: string, q: string, len = 90) {
  const i = content.toLowerCase().indexOf(q.toLowerCase());
  const start = Math.max(0, i - 25);
  return (i < 0 ? content.slice(0, len) : content.slice(start, start + len)).replace(/\s+/g, " ");
}

export const WELCOME: Omit<Note, "id" | "created" | "updated">[] = [
  {
    title: "Welcome to MindCraft",
    folder: "",
    content: `# Welcome to MindCraft

Your notes live **on this device**. They work offline and nothing is uploaded.

## Try it
- Tap **Edit** to write, **Read** to preview
- Link notes with double brackets: [[Ideas]] or [[Ideas|an alias]]
- Open a note's **Links** panel to see backlinks
- Check the **Graph** tab to see how your notes connect
- Use the search tab to find anything

## Markdown
- [x] Headings, lists, tasks
- [ ] \`inline code\`, **bold**, *italic*, ~~strike~~

> Blockquotes work too.

\`\`\`js
console.log("code blocks too");
\`\`\`

Install it: browser menu, then **Add to Home screen**.
`,
  },
  { title: "Ideas", folder: "", content: "# Ideas\n\nA place for loose thoughts. Back to [[Welcome to MindCraft]].\n\n- Build something small\n- Write it down\n", },
  { title: "Reading list", folder: "Projects", content: "# Reading list\n\nSee [[Ideas]] for what to read next.\n" },
];

const ID_RE = /^[a-z0-9]{4,32}$/i;
/** A copy records the id of the note it was kept from; any plain id shape is accepted, since the copy
 *  must keep that record across a reload for a repeat import to be recognised. */
const IMPORTED_FROM_RE = /^[a-z0-9]{1,64}$/i;
const CONTENT_HASH_RE = /^[0-9a-f]{8}$/;
const str = (v: unknown, max: number) => (typeof v === "string" ? v.slice(0, max) : "");
const cleanFolder = (v: unknown) => str(v, 200).replace(/\\/g, "/").split("/").map((x) => x.trim()).filter(Boolean).join("/");

/** Why a note in an untrusted list was not kept. Every skip is named, so an import can say what it did
 *  not take instead of reporting a smaller number and leaving the person to wonder. */
export type NoteSkipReason =
  | "not an object"
  | "bad id"
  | "empty title"
  | "duplicate id"
  | "over the limit"
  | "content too large";
export type NoteSkip = {
  index: number;
  reason: NoteSkipReason;
  /** for "content too large": which note, and how many characters it holds, so the message can name it */
  title?: string;
  size?: number;
};

export const NOTE_LIMIT = 5000;

/** The largest note the editor will hold. A record past this is never shortened: on load it is kept
 *  exactly as stored, and on import it is refused by name so the person is told which note did not come
 *  in. Truncating it would shorten the stored data a little more on every load. */
export const NOTE_CONTENT_LIMIT = 2_000_000;

/** Validates untrusted data (storage, imported files) and reports what it refused.
 *  Copies only known fields, so nothing else can ride along. */
export function sanitizeNotesWithReport(
  raw: unknown,
  opts: { refuseOversized?: boolean } = {},
): { notes: Note[]; skips: NoteSkip[]; total: number } {
  if (!Array.isArray(raw)) return { notes: [], skips: [], total: 0 };
  const seen = new Set<string>();
  const notes: Note[] = [];
  const skips: NoteSkip[] = [];
  raw.forEach((r, index) => {
    if (index >= NOTE_LIMIT) {
      skips.push({ index, reason: "over the limit" });
      return;
    }
    if (!r || typeof r !== "object") {
      skips.push({ index, reason: "not an object" });
      return;
    }
    const o = r as Record<string, unknown>;
    const id = typeof o.id === "string" && ID_RE.test(o.id) ? o.id : "";
    const title = str(o.title, 200).replace(/[\u0000-\u001f]/g, " ").trim();
    if (!id) {
      skips.push({ index, reason: "bad id" });
      return;
    }
    if (!title) {
      skips.push({ index, reason: "empty title" });
      return;
    }
    if (seen.has(id)) {
      skips.push({ index, reason: "duplicate id" });
      return;
    }
    const content = typeof o.content === "string" ? o.content : "";
    if (content.length > NOTE_CONTENT_LIMIT && opts.refuseOversized) {
      // an import names the note it did not take instead of keeping a shortened copy of it
      skips.push({ index, reason: "content too large", title, size: content.length });
      return;
    }
    seen.add(id);
    const n = (v: unknown) => (typeof v === "number" && Number.isFinite(v) ? v : Date.now());
    const deletedAt = typeof o.deletedAt === "number" && Number.isFinite(o.deletedAt) && o.deletedAt > 0 ? o.deletedAt : undefined;
    // never slice: a note read from storage comes back whole, so a load cannot shorten what is stored
    // importedFrom records which note in a backup this row is a kept copy of, so importing the same
    // file again does not add a second copy of it
    const importedFrom = typeof o.importedFrom === "string" && IMPORTED_FROM_RE.test(o.importedFrom) ? o.importedFrom : undefined;
    const importedHash = typeof o.importedHash === "string" && CONTENT_HASH_RE.test(o.importedHash) ? o.importedHash : undefined;
    notes.push({
      id, title, folder: cleanFolder(o.folder), content, created: n(o.created), updated: n(o.updated),
      ...(deletedAt ? { deletedAt } : {}), ...(importedFrom ? { importedFrom } : {}), ...(importedHash ? { importedHash } : {}),
    });
  });
  return { notes, skips, total: raw.length };
}

/** Validates untrusted data (storage, imported files). Copies only known fields, so nothing else can
 *  ride along. Use sanitizeNotesWithReport when the caller has to say what it skipped. */
export function sanitizeNotes(raw: unknown): Note[] {
  return sanitizeNotesWithReport(raw).notes;
}
export function sanitizeFolders(raw: unknown): string[] {
  return Array.isArray(raw) ? Array.from(new Set(raw.slice(0, 2000).map(cleanFolder).filter(Boolean))) : [];
}
export const safeFileName = (t: string) => t.replace(/[\\/:*?"<>|\u0000-\u001f]/g, "_").slice(0, 100) || "note";

/** One-time rename of the old seeded welcome note, so an existing install does not keep showing the
 *  previous app name inside its own data. Only touches a note titled exactly the old seed title. */
export function migrateBrand(notes: Note[]): Note[] {
  const OLD = "Welcome to MDCraft";
  const NEW = "Welcome to MindCraft";
  const oldNote = notes.find((n) => n.title === OLD);
  if (!oldNote || notes.some((n) => n.title === NEW)) return notes;
  const now = Date.now();
  return notes.map((n) => {
    let content = n.content;
    if (n.id === oldNote.id) content = content.replace(/^# Welcome to MDCraft/m, `# ${NEW}`);
    content = content.replace(/\[\[Welcome to MDCraft(\|[^\]]*)?\]\]/g, (m, alias) => `[[${NEW}${alias || ""}]]`);
    const title = n.id === oldNote.id ? NEW : n.title;
    return title === n.title && content === n.content ? n : { ...n, title, content, updated: now };
  });
}

/** The mark carried by an imported copy's title, so the note list itself shows which row came from the
 *  file and which one was already on this device. */
export const IMPORTED_COPY_MARK = "imported copy";

/** A short stable hash of a note's text. A kept copy records the hash of the version that came in, so a
 *  second import of the same file is recognised even after the person edited or renamed that copy. */
export function contentHash(text: string) {
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return (h >>> 0).toString(16).padStart(8, "0");
}

export type ImportAdoption = { added: Note[]; keptBoth: Note[] };

/** A backup note whose id is already here is never dropped and never replaces the local note. The local
 *  note keeps its id, title and content; the incoming note joins as a second copy under a fresh id whose
 *  title carries IMPORTED_COPY_MARK, so both rows are visible in the note list and the user can compare
 *  them and delete whichever they do not want. Notes whose id is new are adopted unchanged. */
export function adoptIncoming(local: Note[], incoming: Note[], now: number): ImportAdoption {
  const taken = new Set(local.map((n) => n.id));
  const all = [...local];
  const added: Note[] = [];
  const keptBoth: Note[] = [];
  for (const rec of incoming) {
    if (!taken.has(rec.id)) {
      taken.add(rec.id);
      all.push(rec);
      added.push(rec);
      continue;
    }
    // importing the same file a second time must not multiply copies: this exact incoming version was
    // already kept, so there is nothing to add - the hash is of the incoming text, so it does not care
    // what the person did to the copy afterwards
    const hash = contentHash(rec.content);
    const already = all.find((n) => n.importedFrom === rec.id && n.importedHash === hash);
    if (already) continue;
    let id = uid();
    while (taken.has(id)) id = uid();
    taken.add(id);
    const copy: Note = { ...rec, id, title: uniqueTitle(all, `${rec.title} (${IMPORTED_COPY_MARK})`), updated: now, importedFrom: rec.id, importedHash: hash };
    all.push(copy);
    added.push(copy);
    keptBoth.push(copy);
  }
  return { added, keptBoth };
}
