/** Notes, folders and the AI configuration live in IndexedDB.

 * localStorage is a synchronous string store of about 5 MB. A notebook with a few pasted articles
 * outgrows it, and the previous code swallowed the resulting quota error, so a note could look
 * saved and be gone after a reload. IndexedDB has room for a real notebook, and its writes can be
 * awaited: a write only counts once the transaction has committed, which is what lets the app tell
 * the truth about whether a change reached the device.
 *
 * Attachment bytes keep their own database (`mindcraft-files`, see lib/attachments.ts). They were
 * already in IndexedDB; moving the bytes between databases would risk them for no gain.
 */
import type { Note } from "./notes";

const DB_NAME = "mindcraft";
const DB_VERSION = 1;
const DOCS = "docs";

export const WORKSPACE_KEY = "workspace";
export const AI_KEY = "ai";

export type Workspace = { notes: Note[]; folders: string[] };

export type SaveState =
  | { state: "idle" }
  | { state: "saving" }
  | { state: "saved"; at: number }
  | { state: "error"; error: string };

export class StorageUnavailable extends Error {}

let dbp: Promise<IDBDatabase> | null = null;

export const indexedDbAvailable = () => typeof indexedDB !== "undefined";

export function openDb(): Promise<IDBDatabase> {
  if (!indexedDbAvailable()) return Promise.reject(new StorageUnavailable("This browser has no IndexedDB."));
  if (!dbp) {
    dbp = new Promise<IDBDatabase>((resolve, reject) => {
      let request: IDBOpenDBRequest;
      try {
        request = indexedDB.open(DB_NAME, DB_VERSION);
      } catch (err) {
        reject(err);
        return;
      }
      request.onupgradeneeded = () => {
        const db = request.result;
        if (!db.objectStoreNames.contains(DOCS)) db.createObjectStore(DOCS, { keyPath: "key" });
      };
      request.onsuccess = () => {
        const db = request.result;
        // another tab wants a newer version: let it, rather than blocking the upgrade
        db.onversionchange = () => db.close();
        resolve(db);
      };
      request.onerror = () => reject(request.error ?? new Error("The database could not be opened."));
      request.onblocked = () => reject(new Error("Another tab is holding the database open."));
    }).catch((err) => {
      dbp = null;
      throw err;
    });
  }
  return dbp;
}

/** Runs one request and resolves only when the transaction has committed, so a resolved write is
 *  a write that is actually on the device. */
function run<T>(mode: IDBTransactionMode, fn: (store: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  return openDb().then(
    (db) =>
      new Promise<T>((resolve, reject) => {
        let tx: IDBTransaction;
        try {
          tx = db.transaction(DOCS, mode);
        } catch (err) {
          reject(err);
          return;
        }
        let result: T;
        let requestError: unknown = null;
        tx.oncomplete = () => (requestError ? reject(requestError) : resolve(result));
        tx.onerror = () => reject(requestError ?? tx.error ?? new Error("The write failed."));
        tx.onabort = () => reject(requestError ?? tx.error ?? new Error("The write was aborted."));
        const request = fn(tx.objectStore(DOCS));
        request.onsuccess = () => {
          result = request.result;
        };
        request.onerror = () => {
          requestError = request.error;
        };
      })
  );
}

type Doc = { key: string; value: unknown };

export async function readDoc<T>(key: string): Promise<T | null> {
  const row = await run<Doc | undefined>("readonly", (store) => store.get(key) as IDBRequest<Doc | undefined>);
  return row ? (row.value as T) : null;
}

export async function writeDoc<T>(key: string, value: T): Promise<void> {
  await run<IDBValidKey>("readwrite", (store) => store.put({ key, value } satisfies Doc));
}

/** Reads, changes and writes one document inside a single readwrite transaction, so two tabs cannot both
 *  read the old value and write over each other's change. Resolves with the value that committed. */
export function updateDoc<T>(key: string, fn: (current: T | null) => T): Promise<T> {
  return openDb().then(
    (db) =>
      new Promise<T>((resolve, reject) => {
        let tx: IDBTransaction;
        try {
          tx = db.transaction(DOCS, "readwrite");
        } catch (err) {
          reject(err);
          return;
        }
        const store = tx.objectStore(DOCS);
        let next: T;
        let failure: unknown = null;
        tx.oncomplete = () => (failure ? reject(failure) : resolve(next));
        tx.onerror = () => reject(failure ?? tx.error ?? new Error("The write failed."));
        tx.onabort = () => reject(failure ?? tx.error ?? new Error("The write was aborted."));
        const get = store.get(key);
        get.onerror = () => { failure = get.error; };
        get.onsuccess = () => {
          const row = get.result as Doc | undefined;
          try {
            next = fn(row ? (row.value as T) : null);
          } catch (err) {
            failure = err;
            try { tx.abort(); } catch { /* already aborting */ }
            return;
          }
          const put = store.put({ key, value: next } satisfies Doc);
          put.onerror = () => { failure = put.error; };
        };
      }),
  );
}

export async function deleteDoc(key: string): Promise<void> {
  await run<undefined>("readwrite", (store) => store.delete(key) as IDBRequest<undefined>);
}

export async function clearDocs(): Promise<void> {
  await run<undefined>("readwrite", (store) => store.clear() as IDBRequest<undefined>);
}

export async function docKeys(): Promise<string[]> {
  const keys = await run<IDBValidKey[]>("readonly", (store) => store.getAllKeys());
  return keys.map(String);
}

/** A stored value with the revision it was written at. The revision is a counter, not a clock: it answers
 *  "has this changed since I looked" across tabs as well as across awaits, which a timestamp cannot. */
export type Revisioned<T> = { value: T; rev: number };

/** The write was refused because the row is no longer the revision the caller saw. */
export class WriteConflict extends Error {}

type RevisionedRow = { key: string; value: unknown; rev: number };

/** Reads a revisioned row. */
export async function readRevisioned<T>(key: string): Promise<Revisioned<T> | null> {
  const row = await run<RevisionedRow | undefined>("readonly", (store) => store.get(key) as IDBRequest<RevisionedRow | undefined>);
  return row ? { value: row.value as T, rev: row.rev } : null;
}

/** Writes a revisioned row only if it is still the revision the caller saw.
 *
 *  This is the whole of the cross-tab safety: the comparison and the write happen in one transaction, so
 *  the revision that is compared is the revision that is about to be overwritten. A tab that has been
 *  sitting on an old copy therefore refuses instead of writing its stale copy over another tab's work.
 *  Passing null as the expected revision means "this row should not exist yet" and is refused if it does. */
export async function writeRevisioned<T>(key: string, value: T, expectedRev: number | null): Promise<Revisioned<T>> {
  const db = await openDb();
  return new Promise<Revisioned<T>>((resolve, reject) => {
    let tx: IDBTransaction;
    try {
      tx = db.transaction(DOCS, "readwrite");
    } catch (err) {
      reject(err);
      return;
    }
    const store = tx.objectStore(DOCS);
    let next: Revisioned<T> | null = null;
    let failure: unknown = null;
    const get = store.get(key) as IDBRequest<RevisionedRow | undefined>;
    get.onsuccess = () => {
      const row = get.result;
      const currentRev = row ? row.rev : null;
      if (currentRev !== expectedRev) {
        failure = new WriteConflict(
          row
            ? "This note changed in another tab, so nothing was written over it."
            : "This note is no longer on the device, so nothing was written.",
        );
        try { tx.abort(); } catch { /* already finished */ }
        return;
      }
      next = { value, rev: (row ? row.rev : 0) + 1 };
      store.put({ key, value, rev: next.rev } satisfies RevisionedRow);
    };
    get.onerror = () => { failure = get.error; try { tx.abort(); } catch { /* already finished */ } };
    tx.oncomplete = () => (next ? resolve(next) : reject(failure ?? new Error("The write failed.")));
    tx.onabort = () => reject(failure ?? tx.error ?? new Error("The write was aborted."));
    tx.onerror = () => reject(failure ?? tx.error ?? new Error("The write failed."));
  });
}

/** Deletes a revisioned row only if it is still the revision the caller saw, in one transaction. */
export async function deleteIfRevision(key: string, expectedRev: number): Promise<void> {
  const db = await openDb();
  return new Promise<void>((resolve, reject) => {
    let tx: IDBTransaction;
    try {
      tx = db.transaction(DOCS, "readwrite");
    } catch (err) {
      reject(err);
      return;
    }
    const store = tx.objectStore(DOCS);
    let failure: unknown = null;
    let done = false;
    const get = store.get(key) as IDBRequest<RevisionedRow | undefined>;
    get.onsuccess = () => {
      const row = get.result;
      if (!row || row.rev !== expectedRev) {
        failure = new WriteConflict(row ? "This note changed in another tab, so it was not removed." : "This note is already gone.");
        try { tx.abort(); } catch { /* already finished */ }
        return;
      }
      store.delete(key);
      done = true;
    };
    get.onerror = () => { failure = get.error; try { tx.abort(); } catch { /* already finished */ } };
    tx.oncomplete = () => (done ? resolve() : reject(failure ?? new Error("The delete failed.")));
    tx.onabort = () => reject(failure ?? tx.error ?? new Error("The delete was aborted."));
    tx.onerror = () => reject(failure ?? tx.error ?? new Error("The delete failed."));
  });
}

/** A sentence a person can act on, for the save banner. */
export function describeStorageError(err: unknown): string {
  if (err instanceof StorageUnavailable) return err.message;
  const name = err && typeof err === "object" && "name" in err ? String((err as { name: unknown }).name) : "";
  if (name === "QuotaExceededError") return "This device is out of space for MindCraft. Free some space, then tap Retry.";
  if (name === "SecurityError" || name === "InvalidStateError") return "This browser is blocking storage for MindCraft, which happens in some private windows.";
  if (name === "NotFoundError" || name === "VersionError") return "The local database could not be opened. Reload the app, then tap Retry.";
  const message = err instanceof Error ? err.message : "";
  return message ? message : "The device refused to store the change.";
}
