import { norm, renameLinks } from "./links";
import { preparedNote } from "./link-cache";
import { indexableText } from "./index-text";
import { NOTE_CONTENT_LIMIT } from "./limits";

/** `favouritedAt` is when the note was favourited, not whether it is: the favourites list is ordered by
 *  it, so a boolean would need a second list to know the order, and that second list is the thing that
 *  goes stale when a note is renamed, moved or deleted. It lives on the note for the same reason: a
 *  rename rewrites titles and links and never the record, so the mark survives it, and a note carried to
 *  another space carries it too. Absent means not favourited, which is what every note written before
 *  this field reads as. */
/** `writtenBy` is who wrote the note when it was not him: `"ai"` for a note the assistant wrote from his own
 *  material. It is a record field rather than frontmatter, so the note's text is exactly what the assistant
 *  wrote and opening it never edits it; the properties bar shows it as the author row, and the note list and
 *  the editor mark it so an assistant-written note is never mistaken for one he wrote. */
export type Note = { id: string; title: string; folder: string; content: string; created: number; updated: number; deletedAt?: number; favouritedAt?: number; importedFrom?: string; importedHash?: string; importedLength?: number; writtenBy?: "ai" };

/** A note in the trash keeps its row and its content; only this stamp marks it. Notes written before
 *  the trash existed simply have no `deletedAt`, which reads as "not deleted". */
export const isDeleted = (n: Note) => n.deletedAt !== undefined;
export const activeNotes = (notes: Note[]) => notes.filter((n) => n.deletedAt === undefined);
export const trashedNotes = (notes: Note[]) => notes.filter((n) => n.deletedAt !== undefined).sort((a, b) => (b.deletedAt ?? 0) - (a.deletedAt ?? 0));

export const uid = () => Math.random().toString(36).slice(2, 10) + Date.now().toString(36).slice(-4);
export { norm };

export function findByTitle(notes: Note[], title: string) {
  const t = norm(title);
  return notes.find((n) => norm(n.title) === t);
}

/** Who points here. The targets of each note come from `preparedNote`, which rescans a note only when that
 *  note has changed: this used to run a link scan over the whole library on every editor render. */
export function backlinks(notes: Note[], note: Note) {
  const t = norm(note.title);
  return notes.filter((n) => n.id !== note.id && preparedNote(n).links.some((l) => l.key === t));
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

/** A note is seeded with its title as the first heading, and the editor's header owns the title. Read mode
 *  therefore drops that one heading - the one whose text is the note's own name - and nothing else: a `#
 *  Something` further down, or a first heading that names something else, is the user's text and stays. */
export function stripTitleHeading(title: string, content: string): { body: string; removed: number } {
  // The end of the document is a line ending too: a note that is nothing but its heading has no "\n" after
  // the title line, and it is still the title line. Without this the header kept the name field for that
  // shape while the body showed the heading, so two places claimed to own the note's name.
  const m = /^\uFEFF?#[ \t]+(.+?)[ \t]*(?:\r?\n|$)/.exec(content);
  if (!m) return { body: content, removed: 0 };
  if (norm(m[1]) !== norm(title)) return { body: content, removed: 0 };
  const body = content.slice(m[0].length).replace(/^\s*\n/, "");
  // The body is a suffix of the content, so what the cut took is the difference. A caller that maps an
  // offset measured in the body back into the note adds this; recomputing it from the match above would be a
  // second copy of the rule, and the two copies drift the first time the rule changes.
  return { body, removed: content.length - body.length };
}

export function withoutTitleHeading(title: string, content: string): string {
  return stripTitleHeading(title, content).body;
}

/** The direction a piece of text reads in, decided by its first strong character. A note titled in Arabic
 *  puts its meta line under the title's own edge; without this the title sits at the right of the sheet and
 *  its date sits at the left, which reads as two unrelated lines. */
export function textDirection(s: string): "rtl" | "ltr" {
  const rtl = /[\u0590-\u08FF\uFB1D-\uFDFF\uFE70-\uFEFF]/.exec(s);
  const ltr = /[A-Za-z\u00C0-\u024F]/.exec(s);
  if (!rtl) return "ltr";
  if (!ltr) return "rtl";
  return rtl.index < ltr.index ? "rtl" : "ltr";
}

export type TitleSurface = "list" | "read" | "edit";

/** The title renders exactly once on screen, on whichever surface is showing it. Read mode drops the
 *  heading that repeats the name, so the header carries it; edit mode shows the source, and a source whose
 *  first line is the note's own name carries the title itself, so the header drops it there instead. One
 *  predicate, both modes, so the two can never disagree about who owns the name. */
export function titleInHeader(mode: TitleSurface, title: string, content: string): boolean {
  if (mode !== "edit") return true;
  return withoutTitleHeading(title, content) === content;
}

/** The other half of the same rule: does the body itself show the title? Only in edit mode, and only when
 *  the source's first line is the note's own name. */
export function titleInBody(mode: TitleSurface, title: string, content: string): boolean {
  return mode === "edit" && withoutTitleHeading(title, content) !== content;
}

export function snippet(content: string, q: string, len = 90) {
  // Cut from the indexable text, not the raw note: a snippet that quoted a `%%comment%%` would show what
  // the note hides, and one that started inside the frontmatter block would show a property as body text.
  // The mask keeps every offset, so the words a person sees are still the note's own.
  content = indexableText(content);
  const i = content.toLowerCase().indexOf(q.toLowerCase());
  const start = Math.max(0, i - 25);
  // Trimmed, because the mask leaves spaces where a frontmatter block or a comment was, and a row that
  // begins with a screenful of blank space says nothing about the note.
  return (i < 0 ? content.slice(0, len) : content.slice(start, start + len)).replace(/\s+/g, " ").trim();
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
- Use the search field to find anything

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
const CONTENT_HASH_RE = /^[0-9a-f]{64}$/;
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
/** What a repairing load had to change to keep every stored record. */
export type NoteRepairs = { beyondLimit: number; ids: number; titles: number; duplicates: number };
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
// One home for the constant, so a limit and the code that enforces it cannot drift apart. Imported for
// this file's own use and re-exported so every existing importer keeps its import path.
export { NOTE_CONTENT_LIMIT };

/** How a caller wants untrusted notes read. Both options exist for the import path; a plain load
 *  passes neither, so a stored record is never quietly turned into a copy. */
export type SanitizeOptions = {
  /** An import refuses a note it cannot hold instead of keeping a shortened copy of it. */
  refuseOversized?: boolean;
  /** An import keeps a second note that carries an id already seen in the same file, as a copy under a
   *  fresh id. Only parseBackup passes this. A load never does: a repeated id in stored data is a broken
   *  record, and importing a copy of a broken record is not a favour. */
  keepDuplicateIds?: boolean;
  /** An import never believes a file about its own provenance: importedFrom, importedHash and
   *  importedLength are dropped on the way in, so only adoptIncoming can mark a note as a copy. A file
   *  that claimed to be a copy of something would otherwise make a real import look already done. */
  stripProvenance?: boolean;
  /** A load repairs what it can instead of dropping it: a record past the limit is kept (the limit
   *  guards creating notes, not reading them), an unusable id gets a fresh one, and a note with no title
   *  is titled from its own first line of text. Dropping any of them on load is data loss with no
   *  message: the next autosave writes the shorter list over the stored document. Every repair is
   *  counted in the report so the caller can say what it did. */
  repairBrokenRecords?: boolean;
};

/** Validates untrusted data (storage, imported files) and reports what it refused.
 *  A record that is not an object at all is skipped and not reported: there is nothing in it to name,
 *  and it cannot hold a note. Every other reason a record was not kept is reported.
 *  Copies only known fields, so nothing else can ride along. */
export function sanitizeNotesWithReport(
  raw: unknown,
  opts: SanitizeOptions = {},
): { notes: Note[]; skips: NoteSkip[]; total: number; keptCopies: { title: string }[]; repairs: NoteRepairs } {
  const repairs: NoteRepairs = { beyondLimit: 0, ids: 0, titles: 0, duplicates: 0 };
  if (!Array.isArray(raw)) return { notes: [], skips: [], total: 0, keptCopies: [], repairs };
  const seen = new Set<string>();
  const notes: Note[] = [];
  const skips: NoteSkip[] = [];
  const keptCopies: { title: string }[] = [];
  raw.forEach((r, index) => {
    if (index >= NOTE_LIMIT) {
      if (!opts.repairBrokenRecords) {
        skips.push({ index, reason: "over the limit" });
        return;
      }
      // kept: the limit is about how many notes the app will create, not about how many it will read
      repairs.beyondLimit += 1;
    }
    if (!r || typeof r !== "object") {
      skips.push({ index, reason: "not an object" });
      return;
    }
    const o = r as Record<string, unknown>;
    const storedId = typeof o.id === "string" && ID_RE.test(o.id) ? o.id : "";
    let title = str(o.title, 200).replace(/[\u0000-\u001f]/g, " ").trim();
    if (!storedId) {
      if (!opts.repairBrokenRecords) {
        skips.push({ index, reason: "bad id" });
        return;
      }
      repairs.ids += 1;
    }
    const content = typeof o.content === "string" ? o.content : "";
    if (!title) {
      if (!opts.repairBrokenRecords) {
        skips.push({ index, reason: "empty title" });
        return;
      }
      // the note's own first line is the name a person would recognise; only a truly empty note falls
      // back to a placeholder, and it is a real note either way
      title = (content.split("\n").map((l) => l.trim()).find(Boolean) || "Untitled note").slice(0, 200);
      repairs.titles += 1;
    }
    // a fresh id has to be unique against the records already kept, not against the stored ones only
    const freshId = () => { let fresh = uid(); while (seen.has(fresh)) fresh = uid(); return fresh; };
    let id = storedId || freshId();
    if (content.length > NOTE_CONTENT_LIMIT && opts.refuseOversized) {
      // an import names the note it did not take instead of keeping a shortened copy of it
      skips.push({ index, reason: "content too large", title, size: content.length });
      return;
    }
    const repeated = seen.has(id);
    if (repeated) {
      if (opts.repairBrokenRecords && !opts.keepDuplicateIds) {
        // A repeated id is a broken record, not a note to throw away. One note under an id another note
        // already holds is the same silent loss as a note with an unusable id, so it gets a fresh id and
        // is counted, and the person is told. An import is the one caller that wants a copy instead.
        id = freshId();
        repairs.duplicates += 1;
      } else if (!opts.keepDuplicateIds) {
        skips.push({ index, reason: "duplicate id" });
        return;
      }
      // The file lists this id twice. The record is kept exactly as the file wrote it and reported, so
      // the import decides the copy's id and title against the device. Minting them here was wrong: a
      // fresh random id on every parse looked like a new note to the next import, so each import of the
      // same file added another copy, and a title made unique only within the file collided on the device.
      keptCopies.push({ title });
    }
    seen.add(id);
    const n = (v: unknown) => (typeof v === "number" && Number.isFinite(v) ? v : Date.now());
    const deletedAt = typeof o.deletedAt === "number" && Number.isFinite(o.deletedAt) && o.deletedAt > 0 ? o.deletedAt : undefined;
    // never slice: a note read from storage comes back whole, so a load cannot shorten what is stored
    // importedFrom records which note in a backup this row is a kept copy of, so importing the same
    // file again does not add a second copy of it
    const keepProvenance = !opts.stripProvenance;
    const importedFrom = keepProvenance && typeof o.importedFrom === "string" && IMPORTED_FROM_RE.test(o.importedFrom) ? o.importedFrom : undefined;
    const importedHash = keepProvenance && typeof o.importedHash === "string" && CONTENT_HASH_RE.test(o.importedHash) ? o.importedHash : undefined;
    const importedLength = keepProvenance && typeof o.importedLength === "number" && Number.isInteger(o.importedLength) && o.importedLength >= 0 ? o.importedLength : undefined;
    // A favourite is a moment, so it is kept only when it is a usable one. It is not provenance: a file
    // that says its note was favourited is telling the truth about that note, and dropping it would lose
    // a star on every restore.
    const favouritedAt = typeof o.favouritedAt === "number" && Number.isFinite(o.favouritedAt) && o.favouritedAt > 0 ? o.favouritedAt : undefined;
    notes.push({
      id, title, folder: cleanFolder(o.folder), content, created: n(o.created), updated: n(o.updated),
      ...(deletedAt ? { deletedAt } : {}), ...(favouritedAt ? { favouritedAt } : {}),
      ...(importedFrom ? { importedFrom } : {}),
      ...(importedHash ? { importedHash } : {}), ...(importedLength !== undefined ? { importedLength } : {}),
      // Who wrote it travels with the note like any other record field: only the one value the app knows how
      // to mean is kept, so a hand-edited record cannot invent a third author.
      ...(o.writtenBy === "ai" ? { writtenBy: "ai" as const } : {}),
    });
  });
  return { notes, skips, total: raw.length, keptCopies, repairs };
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
    // through the link module, so the migration cannot rewrite the same characters inside code either
    content = renameLinks(content, OLD, NEW);
    const title = n.id === oldNote.id ? NEW : n.title;
    return title === n.title && content === n.content ? n : { ...n, title, content, updated: now };
  });
}

/** The mark carried by an imported copy's title, so the note list itself shows which row came from the
 *  file and which one was already on this device. */
export const IMPORTED_COPY_MARK = "imported copy";

const SHA256_K = new Uint32Array([
  0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
  0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
  0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
  0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
  0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
  0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
  0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
  0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2,
]);

/** SHA-256 of a note's text, as 64 hex characters, written here so a kept copy can recognise the exact
 *  version that came in without adding a dependency and without an async call. A 32-bit hash collides
 *  easily enough to drop an incoming note silently, which is why this one is 256 bits. */
export function contentHash(text: string) {
  const msg = new TextEncoder().encode(text);
  const padded = new Uint8Array(Math.ceil((msg.length + 9) / 64) * 64);
  padded.set(msg);
  padded[msg.length] = 0x80;
  const view = new DataView(padded.buffer);
  const bits = msg.length * 8;
  view.setUint32(padded.length - 8, Math.floor(bits / 4_294_967_296));
  view.setUint32(padded.length - 4, bits >>> 0);
  const h = new Uint32Array([0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a, 0x510e527f, 0x9b05688c, 0x1f83d9ab, 0x5be0cd19]);
  const w = new Uint32Array(64);
  const rotr = (x: number, n: number) => (x >>> n) | (x << (32 - n));
  for (let off = 0; off < padded.length; off += 64) {
    for (let i = 0; i < 16; i++) w[i] = view.getUint32(off + i * 4);
    for (let i = 16; i < 64; i++) {
      const s0 = rotr(w[i - 15], 7) ^ rotr(w[i - 15], 18) ^ (w[i - 15] >>> 3);
      const s1 = rotr(w[i - 2], 17) ^ rotr(w[i - 2], 19) ^ (w[i - 2] >>> 10);
      w[i] = (w[i - 16] + s0 + w[i - 7] + s1) >>> 0;
    }
    let a = h[0], b = h[1], c = h[2], d = h[3], e = h[4], f = h[5], g = h[6], k = h[7];
    for (let i = 0; i < 64; i++) {
      const S1 = rotr(e, 6) ^ rotr(e, 11) ^ rotr(e, 25);
      const ch = (e & f) ^ (~e & g);
      const t1 = (k + S1 + ch + SHA256_K[i] + w[i]) >>> 0;
      const S0 = rotr(a, 2) ^ rotr(a, 13) ^ rotr(a, 22);
      const maj = (a & b) ^ (a & c) ^ (b & c);
      const t2 = (S0 + maj) >>> 0;
      k = g; g = f; f = e; e = (d + t1) >>> 0; d = c; c = b; b = a; a = (t1 + t2) >>> 0;
    }
    h[0] = (h[0] + a) >>> 0; h[1] = (h[1] + b) >>> 0; h[2] = (h[2] + c) >>> 0; h[3] = (h[3] + d) >>> 0;
    h[4] = (h[4] + e) >>> 0; h[5] = (h[5] + f) >>> 0; h[6] = (h[6] + g) >>> 0; h[7] = (h[7] + k) >>> 0;
  }
  return Array.from(h, (x) => x.toString(16).padStart(8, "0")).join("");
}

export type ImportAdoption = {
  /** Notes added to the device. */
  added: Note[];
  /** Copies kept because the device already had a note under that id. */
  keptBoth: Note[];
  /** Copies kept because the file itself listed the id twice. */
  keptFileCopies: Note[];
  /** Notes that were in the trash and are back because the file asked for them again. */
  restored: Note[];
  /** Notes this file already put here, which add nothing. */
  alreadyImported: number;
  /** Notes the file itself listed more than once, and how many times it listed each. Nothing was
   *  imported before; these were added once. */
  repeatedInFile: { id: string; title: string; times: number }[];
};

/** The id a copy gets: derived from the note it came from, its text hash and its length, so the same
 *  incoming version always lands on the same id instead of a new random one on every parse. */
function copyId(sourceId: string, hash: string, length: number, taken: Map<string, Note>) {
  const base = contentHash(`${sourceId}:${hash}:${length}`).slice(0, 12);
  let id = base;
  let i = 2;
  while (taken.has(id)) id = `${base.slice(0, 10)}${(i++).toString(36).padStart(2, "0")}`;
  return id;
}

/** Works out what an import does with each note in a file, without touching the device.
 *
 *  Outcomes, checked in this order:
 *  1. A copy of this exact incoming version is already here (same source id, same text hash, same
 *     length). If that copy is in the trash it is put back and reported, because the person deleted it
 *     and has now asked for that file again. Otherwise there is nothing to add.
 *  2. The id is free on the device: the note is adopted unchanged.
 *  3. The device already has a note under that id. If it is identical, nothing is added (or it comes back
 *     from the trash); otherwise both are kept and the incoming note becomes a copy under a derived id
 *     with a title carrying IMPORTED_COPY_MARK, made unique against the device.
 *  A collision with a note added earlier in this same file is reported separately from a collision with
 *  the device, so the import can say which case it was. */
export function adoptIncoming(local: Note[], incoming: Note[], now: number): ImportAdoption {
  const all = [...local];
  const taken = new Map(all.map((n) => [n.id, n] as const));
  const onDevice = new Set(local.map((n) => n.id));
  const added: Note[] = [];
  const keptBoth: Note[] = [];
  const keptFileCopies: Note[] = [];
  const restored: Note[] = [];
  const addedHere = new Set<string>();
  const countedAlready = new Set<string>();
  let alreadyImported = 0;
  const repeatedInFile: { id: string; title: string; times: number }[] = [];

  const backFromTrash = (note: Note) => {
    const back: Note = { ...note, deletedAt: undefined, updated: now };
    const at = all.findIndex((n) => n.id === note.id);
    if (at >= 0) all[at] = back;
    taken.set(back.id, back);
    restored.push(back);
  };

  for (const rec of incoming) {
    const hash = contentHash(rec.content);
    const length = rec.content.length;
    const kept = all.find((n) => n.importedFrom === rec.id && n.importedHash === hash && n.importedLength === length);
    if (kept) {
      if (kept.deletedAt !== undefined) backFromTrash(kept);
      else alreadyImported++;
      continue;
    }
    const same = taken.get(rec.id);
    if (!same) {
      all.push(rec);
      taken.set(rec.id, rec);
      added.push(rec);
      addedHere.add(rec.id);
      continue;
    }
    // A note the person renamed is still the same note. When the match is in the trash, identify it by
    // id and text rather than by title, so renaming a copy before deleting it cannot defeat the restore.
    const sameNote = same.deletedAt !== undefined
      ? same.content === rec.content
      : same.title === rec.title && same.content === rec.content && same.folder === rec.folder;
    if (sameNote) {
      if (same.deletedAt !== undefined) backFromTrash(same);
      else if (addedHere.has(same.id)) {
        // the file listed this note again: say how many times it listed it, not how many notes it listed
        const seen = repeatedInFile.find((r) => r.id === same.id);
        if (seen) seen.times++;
        else repeatedInFile.push({ id: same.id, title: same.title, times: 2 });
      }
      // one note already here is one note, however many times the file lists it
      else if (!countedAlready.has(same.id)) { countedAlready.add(same.id); alreadyImported++; }
      continue;
    }
    const id = copyId(rec.id, hash, length, taken);
    const copy: Note = {
      ...rec, id, title: uniqueTitle(all, `${rec.title} (${IMPORTED_COPY_MARK})`), updated: now,
      importedFrom: rec.id, importedHash: hash, importedLength: length,
    };
    all.push(copy);
    taken.set(id, copy);
    added.push(copy);
    if (onDevice.has(rec.id)) keptBoth.push(copy);
    else keptFileCopies.push(copy);
  }
  return { added, keptBoth, keptFileCopies, restored, alreadyImported, repeatedInFile };
}
