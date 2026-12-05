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

function tx<T>(mode: IDBTransactionMode, fn: (s: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  return db().then((d) => new Promise<T>((res, rej) => {
    const t = d.transaction(STORE, mode);
    const req = fn(t.objectStore(STORE));
    req.onsuccess = () => res(req.result);
    req.onerror = () => rej(req.error);
  }));
}

const newId = () => (crypto.randomUUID ? crypto.randomUUID().replace(/-/g, "").slice(0, 20) : Math.random().toString(36).slice(2, 14) + Date.now().toString(36));

/** Blob URLs for every stored file, kept in memory so markdown rendering stays synchronous. */
const urls = new Map<string, string>();

export const urlFor = (id: string) => urls.get(id) ?? "";

export async function putFile(f: File): Promise<Attachment> {
  const rec = { id: newId(), name: f.name.slice(0, 200), type: f.type || "application/octet-stream", size: f.size, blob: f };
  await tx("readwrite", (s) => s.put(rec));
  urls.set(rec.id, URL.createObjectURL(f));
  return { id: rec.id, name: rec.name, type: rec.type, size: rec.size };
}

export async function getFile(id: string) {
  const rec = await tx<{ id: string; name: string; type: string; blob: Blob } | undefined>("readonly", (s) => s.get(id) as IDBRequest<{ id: string; name: string; type: string; blob: Blob } | undefined>);
  return rec ?? null;
}

export async function listFiles(): Promise<Attachment[]> {
  const all = await tx<{ id: string; name: string; type: string; size: number }[]>("readonly", (s) => s.getAll() as IDBRequest<{ id: string; name: string; type: string; size: number }[]>);
  return all.map(({ id, name, type, size }) => ({ id, name, type, size }));
}

/** The file ids a note's text refers to, so deleting a note can release the bytes it was holding. */
export function attachmentIds(content: string): string[] {
  const out = new Set<string>();
  for (const m of content.matchAll(/attach:([A-Za-z0-9_-]+)/g)) out.add(m[1]);
  return [...out];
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

/** Puts a file back under its original id, so `attach:<id>` references in notes keep resolving. */
export async function restoreFile(rec: { id: string; name: string; type: string; blob: Blob }) {
  const size = rec.blob.size;
  await tx("readwrite", (s) => s.put({ id: rec.id, name: rec.name, type: rec.type, size, blob: rec.blob }));
  if (!urls.has(rec.id)) urls.set(rec.id, URL.createObjectURL(rec.blob));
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
