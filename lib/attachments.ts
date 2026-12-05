/** Local-only file attachments. Bytes live in IndexedDB (localStorage is far too small for images);
 *  a note only ever stores a reference like `attach:<id>`, never the bytes. Nothing is uploaded. */
export type Attachment = { id: string; name: string; type: string; size: number };

const DB = "mindcraft-files";
const STORE = "files";
let dbp: Promise<IDBDatabase> | null = null;

function db(): Promise<IDBDatabase> {
  if (!dbp) {
    dbp = new Promise((res, rej) => {
      const r = indexedDB.open(DB, 1);
      r.onupgradeneeded = () => { const d = r.result; if (!d.objectStoreNames.contains(STORE)) d.createObjectStore(STORE, { keyPath: "id" }); };
      r.onsuccess = () => res(r.result);
      r.onerror = () => rej(r.error);
    });
  }
  return dbp;
}

/** Runs one request and resolves only when the transaction has committed, the same rule lib/store.ts
 *  uses: a resolved write is a write that is actually on the device. An aborted transaction, which is
 *  what a full disk produces, rejects instead of looking like a success. */
function tx<T>(mode: IDBTransactionMode, fn: (s: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  return db().then((d) => new Promise<T>((res, rej) => {
    let t: IDBTransaction;
    try {
      t = d.transaction(STORE, mode);
    } catch (err) {
      rej(err);
      return;
    }
    let result: T;
    let failure: unknown = null;
    t.oncomplete = () => (failure ? rej(failure) : res(result));
    t.onerror = () => rej(failure ?? t.error ?? new Error("The file could not be stored."));
    t.onabort = () => rej(failure ?? t.error ?? new Error("Storing the file was aborted, most likely because the device is full."));
    const req = fn(t.objectStore(STORE));
    req.onsuccess = () => { result = req.result; };
    req.onerror = () => { failure = req.error; };
  }));
}

const newId = () => (crypto.randomUUID ? crypto.randomUUID().replace(/-/g, "").slice(0, 20) : Math.random().toString(36).slice(2, 14) + Date.now().toString(36));

/** The most a single file may add to a note. A note's bytes live in this browser's database next to the
 *  notes themselves, and a phone's quota is not large: a 25 MB video picked from the camera roll would
 *  take the whole notebook's room and fail every later save. One constant, named here so the message and
 *  the check cannot drift apart. */
export const MAX_ATTACHMENT_BYTES = 10 * 1024 * 1024;

/** A file the note cannot take, with the sentence a person can act on. Thrown rather than returned so a
 *  caller cannot forget to check it: the loop that attaches several files catches it per file. */
export class AttachmentTooLarge extends Error {
  constructor(name: string, size: number) {
    super(`"${name}" is ${(size / 1_048_576).toFixed(1)} MB, and a single file can be at most ${MAX_ATTACHMENT_BYTES / 1_048_576} MB.`);
    this.name = "AttachmentTooLarge";
  }
}

/** Blob URLs for every stored file, kept in memory so markdown rendering stays synchronous. */
const urls = new Map<string, string>();

export const urlFor = (id: string) => urls.get(id) ?? "";

export async function putFile(f: File): Promise<Attachment> {
  if (f.size > MAX_ATTACHMENT_BYTES) throw new AttachmentTooLarge(f.name, f.size);
  const rec = { id: newId(), name: f.name.slice(0, 200), type: f.type || "application/octet-stream", size: f.size, blob: f };
  await tx("readwrite", (s) => s.put(rec));
  urls.set(rec.id, URL.createObjectURL(f));
  return { id: rec.id, name: rec.name, type: rec.type, size: rec.size };
}

export async function getFile(id: string) {
  type Rec = { id: string; name: string; type: string; size: number; blob: Blob };
  const rec = await tx<Rec | undefined>("readonly", (s) => s.get(id) as IDBRequest<Rec | undefined>);
  return rec ?? null;
}

export async function listFiles(): Promise<Attachment[]> {
  const all = await tx<{ id: string; name: string; type: string; size: number }[]>("readonly", (s) => s.getAll() as IDBRequest<{ id: string; name: string; type: string; size: number }[]>);
  return all.map(({ id, name, type, size }) => ({ id, name, type, size }));
}

export async function removeFile(id: string) {
  await tx("readwrite", (s) => s.delete(id));
  const u = urls.get(id);
  if (u) { URL.revokeObjectURL(u); urls.delete(id); }
}

export async function clearFiles() {
  await tx("readwrite", (s) => s.clear());
  for (const u of urls.values()) URL.revokeObjectURL(u);
  urls.clear();
}

/** Loads every stored file into memory once per app start. */
export async function loadAllUrls() {
  try {
    const all = await tx<{ id: string; blob: Blob }[]>("readonly", (s) => s.getAll() as IDBRequest<{ id: string; blob: Blob }[]>);
    for (const r of all) if (!urls.has(r.id) && r.blob) urls.set(r.id, URL.createObjectURL(r.blob));
  } catch {
    /* no IndexedDB (private mode, storage blocked): attachments stay unavailable */
  }
}

/** Saves a copy of an attachment to the device (used for non-image files and for export). */
export async function downloadFile(id: string) {
  const rec = await getFile(id);
  if (!rec) return;
  const a = document.createElement("a");
  a.href = URL.createObjectURL(rec.blob);
  a.download = rec.name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 10_000);
}

export type StoredFile = { id: string; name: string; type: string; size: number; blob: Blob };

/** Every stored file with its bytes, for backups. */
export async function allFiles(): Promise<StoredFile[]> {
  const all = await tx<StoredFile[]>("readonly", (s) => s.getAll() as IDBRequest<StoredFile[]>);
  return all.filter((r) => r && r.blob);
}

export type RestoredFile = { id: string; keptSeparately: boolean };

/** Rewrites `attach:<old>` references in note content to `attach:<new>`.
 *
 *  An import that finds a file id already on the device keeps both copies and stores the incoming bytes
 *  under a fresh id. The notes that came in with that file still say `attach:<old>`, and `<old>` is now
 *  the file that was already here: the note would open somebody else's bytes. This is the step that makes
 *  the reference follow the copy that actually came in with it.
 *
 *  The match is the whole id, not a prefix: `attach:file0001` must not rewrite `attach:file00012`. */
export function remapAttachmentRefs<T extends { content: string }>(notes: T[], renames: Map<string, string>): T[] {
  if (!renames.size) return notes;
  return notes.map((n) => {
    let content = n.content;
    for (const [from, to] of renames) {
      const pattern = new RegExp(`attach:${from.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}(?![A-Za-z0-9_-])`, "g");
      content = content.replace(pattern, `attach:${to}`);
    }
    return content === n.content ? n : { ...n, content };
  });
}

/** Puts a file back so `attach:<id>` references in notes keep resolving, and never overwrites a file
 *  that is already stored under that id.
 *
 *  If the id is taken, the local bytes stay exactly as they are and the incoming bytes are stored under
 *  a fresh id, with `keptSeparately` telling the caller to say so. ADR-0004 keeps both copies; it does
 *  not pick a winner, and an import is never a reason to lose a file the person already had. */
export async function restoreFile(rec: { id: string; name: string; type: string; blob: Blob }): Promise<RestoredFile> {
  const d = await db();
  const size = rec.blob.size;
  // one readwrite transaction: the id is checked and the bytes are added in the same breath, so two tabs
  // or two fast restores of the same id cannot both see it absent and overwrite each other
  const done = await new Promise<RestoredFile>((res, rej) => {
    let t: IDBTransaction;
    try {
      t = d.transaction(STORE, "readwrite");
    } catch (err) {
      rej(err);
      return;
    }
    const store = t.objectStore(STORE);
    let outcome: RestoredFile | null = null;
    let failure: unknown = null;
    t.oncomplete = () => (outcome ? res(outcome) : rej(failure ?? new Error("The file could not be stored.")));
    t.onerror = () => rej(failure ?? t.error ?? new Error("The file could not be stored."));
    t.onabort = () => rej(failure ?? t.error ?? new Error("Storing the file was aborted, most likely because the device is full."));
    const add = (id: string, keptSeparately: boolean) => {
      const req = store.add({ id, name: rec.name, type: rec.type, size, blob: rec.blob });
      req.onsuccess = () => { outcome = { id, keptSeparately }; };
      req.onerror = (event) => {
        const err = req.error;
        if (err && err.name === "ConstraintError" && !keptSeparately) {
          // that id is already on the device: keep both, and let the transaction continue under a fresh id
          event.preventDefault();
          event.stopPropagation();
          add(newId(), true);
          return;
        }
        failure = err;
      };
    };
    add(rec.id, false);
  });
  if (!urls.has(done.id)) urls.set(done.id, URL.createObjectURL(rec.blob));
  return done;
}

export function blobToBase64(b: Blob): Promise<string> {
  return new Promise((res, rej) => {
    const r = new FileReader();
    r.onload = () => { const s = String(r.result || ""); res(s.slice(s.indexOf(",") + 1)); };
    r.onerror = () => rej(r.error);
    r.readAsDataURL(b);
  });
}

export function base64ToBlob(b64: string, type: string): Blob {
  const bin = atob(b64);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return new Blob([bytes], { type: type || "application/octet-stream" });
}
