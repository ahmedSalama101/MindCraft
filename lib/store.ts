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
/** v2 added settings (ADR-0012 amendment 1); v3 adds the empty semantic store and its space index.
 *  Upgrades never rewrite notes. An older v2 build can't reopen a v3 database, so roll back app code
 *  without rolling back this version/store addition. */
const DB_VERSION = 3;
export const DOCS = "docs";
export const SETTINGS_STORE = "settings";
export const SEMANTIC_STORE = "semantic";

/** The notebook of a device that has not been split into spaces yet. It is the key the migration reads,
 *  proves, and deletes (lib/spaces.ts), and nothing writes it again: a record written here after the move
 *  would be a second notebook the app no longer opens. */
export const WORKSPACE_KEY = "workspace";
/** The index of spaces: one record naming them, so the app knows which notebooks exist before it reads any
 *  of them (ADR-0024). */
export const SPACES_KEY = "spaces";
/** One notebook per space, in the same { notes, folders } shape the single notebook always had. Scoping is
 *  by construction: a surface is handed one space's array and cannot reach another's. */
export const workspaceKey = (spaceId: string) => `workspace:${spaceId}`;
export const AI_KEY = "ai";

export type Workspace = { notes: Note[]; folders: string[] };

export type SaveState =
  | { state: "idle" }
  | { state: "saving" }
  | { state: "saved"; at: number }
  | { state: "error"; error: string };

export class StorageUnavailable extends Error {}

/** A start whose first read failed. The store may hold a whole notebook this run never managed to read,
 *  so nothing may be written over it: a write here is how a storage hiccup becomes lost notes. Every
 *  writer refuses with this, and its message is what the person is shown. */
export class StoreNotReadable extends StorageUnavailable {
  constructor() {
    super(
      "MindCraft could not read your notes when it started, so nothing was saved: writing now would replace notes that are still on this device. Reload to try again.",
    );
  }
}

/** Set when the first read of the workspace failed, which means the store may hold a notebook this run
 *  never saw. The writers below refuse while it is set, so no caller can write over it - not the
 *  autosave, not Retry, not an import - and every refusal carries the same sentence for the banner. */
let unreadable = false;

export function setStoreUnreadable(value: boolean): void {
  unreadable = value;
}

export function storeIsUnreadable(): boolean {
  return unreadable;
}

/** Refuses every write while the store is unreadable. `clearDocs` is deliberately not guarded: erasing
 *  the device is a deliberate act that does not depend on reading what is there. */
function refuseWhenUnreadable(): void {
  if (unreadable) throw new StoreNotReadable();
}

/** Set while a purge is erasing the device. A write that resolves after `clearDocs` would put the notes
 *  the purge removed straight back, so the writers refuse for as long as it lasts. Same refusal mechanism
 *  as StoreNotReadable above: a writer refused for any reason says why, in one sentence, from one place. */
export class StorePurging extends StorageUnavailable {
  constructor() {
    super("MindCraft is erasing this device, so nothing was saved. Wait for the erase to finish, then reload.");
  }
}

let purging = false;

/** Set by the purge, and cleared on the path that reports a failed one: a purge that did not finish must
 *  not leave every later save refused for the rest of the session. */
export function setPurgeInProgress(value: boolean): void {
  purging = value;
}

function refuseWhenPurging(): void {
  if (purging) throw new StorePurging();
}

/** Refuses a write for either reason: a start that could not read, or a purge in progress. One function so
 *  a writer cannot honour one refusal and forget the other. */
export function refuseWrite(): void {
  refuseWhenPurging();
  refuseWhenUnreadable();
}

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
        if (!db.objectStoreNames.contains(SEMANTIC_STORE)) {
          db.createObjectStore(SEMANTIC_STORE, { keyPath: ["space", "id"] }).createIndex("space", "space");
        }
        if (!db.objectStoreNames.contains(SETTINGS_STORE)) db.createObjectStore(SETTINGS_STORE, { keyPath: "key" });
      };
      request.onsuccess = () => {
        const db = request.result;
        // another tab wants a newer version: let it, rather than blocking the upgrade
        db.onversionchange = () => { db.close(); dbp = null; };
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
  refuseWrite();
  await run<IDBValidKey>("readwrite", (store) => store.put({ key, value } satisfies Doc));
}

/** Reads, changes and writes one document inside a single readwrite transaction, so two tabs cannot both
 *  read the old value and write over each other's change. Resolves with the value that committed. */
export function updateDoc<T>(key: string, fn: (current: T | null) => T): Promise<T> {
  try {
    refuseWrite();
  } catch (err) {
    return Promise.reject(err);
  }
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
          try {
            const put = store.put({ key, value: next } satisfies Doc);
            put.onerror = () => { failure = put.error; };
          } catch (err) {
            // A put that throws (a full disk does, before any request exists) is a failed write with the
            // device's own reason, not an exception that escapes this handler and leaves the page with
            // "Uncaught exception in event handler" as the only thing to say.
            failure = err;
            try { tx.abort(); } catch { /* already aborting */ }
          }
        };
      }),
  );
}

/** Writes a record only if its stored revision is still `expectedRev`, in one transaction, and tells the
 *  caller when it is not. The read and the write are queued in the same turn, so a write that nobody
 *  contested is issued exactly when a plain write would be, and a contested one is rolled back by the abort
 *  and left to the caller to merge. `stale` is an answer, not a failure. */
export function writeIfRevision(key: string, value: unknown, expectedRev: number): Promise<"written" | "stale"> {
  try {
    refuseWrite();
  } catch (err) {
    return Promise.reject(err);
  }
  return openDb().then(
    (db) =>
      new Promise<"written" | "stale">((resolve, reject) => {
        let tx: IDBTransaction;
        try {
          tx = db.transaction(DOCS, "readwrite");
        } catch (err) {
          reject(err);
          return;
        }
        const store = tx.objectStore(DOCS);
        let stale = false;
        let failure: unknown = null;
        tx.oncomplete = () => resolve("written");
        tx.onabort = () => (stale ? resolve("stale") : reject(failure ?? tx.error ?? new Error("The write was aborted.")));
        tx.onerror = () => { if (!stale) failure = failure ?? tx.error; };
        try {
          const get = store.get(key) as IDBRequest<Doc | undefined>;
          get.onsuccess = () => {
            const rev = (get.result?.value as { rev?: unknown } | undefined)?.rev;
            if (rev !== expectedRev) {
              stale = true;
              try { tx.abort(); } catch { /* already finished */ }
            }
          };
          // The first reason wins: an abort fails every request still queued, and each of those errors is the
          // abort talking, not the reason for it.
          get.onerror = () => { failure = failure ?? get.error; };
          const put = store.put({ key, value } satisfies Doc);
          put.onerror = () => { failure = failure ?? put.error; };
        } catch (err) {
          failure = failure ?? err;
          try { tx.abort(); } catch { /* already aborting */ }
        }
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

/** Reads one record out of any store, by key. The notes live in `docs`; preferences live in `settings`;
 *  the read has to await the transaction for the same reason a write does. */
export async function readRecord<T>(storeName: string, key: string): Promise<T | null> {
  return openDb().then(
    (db) =>
      new Promise<T | null>((resolve, reject) => {
        let tx: IDBTransaction;
        try {
          tx = db.transaction(storeName, "readonly");
        } catch (err) {
          reject(err);
          return;
        }
        const get = tx.objectStore(storeName).get(key);
        let row: { value?: T } | undefined;
        get.onsuccess = () => {
          row = get.result as { value?: T } | undefined;
        };
        get.onerror = () => reject(get.error);
        tx.oncomplete = () => resolve(row && "value" in row ? ((row.value ?? null) as T | null) : null);
        tx.onerror = () => reject(tx.error ?? new Error("The read failed."));
        tx.onabort = () => reject(tx.error ?? new Error("The read was aborted."));
      }),
  );
}

/** Writes several records into different stores as one transaction, so a caller that has to change two
 *  documents together cannot leave one of them behind. An import is the case this exists for: the notes
 *  and the preferences a file carried land together or not at all. */
export async function putRecords(
  entries: { store: string; key: string; value: unknown; bumpRev?: boolean }[],
): Promise<Record<string, number>> {
  return openDb().then(
    (db) =>
      new Promise<Record<string, number>>((resolve, reject) => {
        // The revision each `bumpRev` entry committed, keyed by the record's key. It is read and written
        // inside this transaction, so a caller that has to remember where the record now stands gets the
        // number that was actually written, not one it reads back after another tab may have written again.
        const revs: Record<string, number> = {};
        const stores = Array.from(new Set(entries.map((e) => e.store)));
        let tx: IDBTransaction;
        try {
          tx = db.transaction(stores, "readwrite");
        } catch (err) {
          reject(err);
          return;
        }
        let failure: unknown = null;
        for (const e of entries) {
          const objects = tx.objectStore(e.store);
          if (!e.bumpRev) {
            const put = objects.put({ key: e.key, value: e.value });
            put.onerror = () => { failure = put.error; };
            continue;
          }
          // A space record carries a revision that other tabs compare against. A writer that replaces the
          // record has to move it forward from what is stored now, in this transaction, or a tab holding the
          // old number would write over the replacement without merging.
          const get = objects.get(e.key);
          get.onerror = () => { failure = get.error; };
          get.onsuccess = () => {
            const stored = (get.result as Doc | undefined)?.value as { rev?: unknown } | undefined;
            const rev = (typeof stored?.rev === "number" ? stored.rev : 0) + 1;
            try {
              revs[e.key] = rev;
              const put = objects.put({ key: e.key, value: { ...(e.value as object), rev } });
              put.onerror = () => { failure = put.error; };
            } catch (err) {
              failure = err;
              try { tx.abort(); } catch { /* already aborting */ }
            }
          };
        }
        tx.oncomplete = () => (failure ? reject(failure) : resolve(revs));
        tx.onerror = () => reject(failure ?? tx.error ?? new Error("The write failed."));
        tx.onabort = () => reject(failure ?? tx.error ?? new Error("The write was aborted."));
      }),
  );
}

/** Deletes one record out of any store, by key. Erase-all uses it to take the preferences back to the
 *  defaults the way it takes the notes: the record goes, and the next read finds nothing and starts over. */
export async function deleteRecord(storeName: string, key: string): Promise<void> {
  await openDb().then(
    (db) =>
      new Promise<void>((resolve, reject) => {
        let tx: IDBTransaction;
        try {
          tx = db.transaction(storeName, "readwrite");
        } catch (err) {
          reject(err);
          return;
        }
        const del = tx.objectStore(storeName).delete(key);
        del.onerror = () => reject(del.error);
        tx.oncomplete = () => resolve();
        tx.onerror = () => reject(tx.error ?? new Error("The delete failed."));
        tx.onabort = () => reject(tx.error ?? new Error("The delete was aborted."));
      }),
  );
}

/** Reads, changes and writes one record inside a single transaction, so two tabs cannot both read the old
 *  value and write over each other's change. `fn` may throw to refuse the write: the transaction aborts
 *  and the promise rejects with that error. */
export function updateRecord<T>(storeName: string, key: string, fn: (current: T | null) => T): Promise<T> {
  return openDb().then(
    (db) =>
      new Promise<T>((resolve, reject) => {
        let tx: IDBTransaction;
        try {
          tx = db.transaction(storeName, "readwrite");
        } catch (err) {
          reject(err);
          return;
        }
        const store = tx.objectStore(storeName);
        let next: T;
        let failure: unknown = null;
        tx.oncomplete = () => (failure ? reject(failure) : resolve(next));
        tx.onerror = () => reject(failure ?? tx.error ?? new Error("The write failed."));
        tx.onabort = () => reject(failure ?? tx.error ?? new Error("The write was aborted."));
        const get = store.get(key);
        get.onerror = () => { failure = get.error; };
        get.onsuccess = () => {
          const row = get.result as { value?: T } | undefined;
          try {
            next = fn(row && "value" in row ? ((row.value ?? null) as T | null) : null);
          } catch (err) {
            failure = err;
            try { tx.abort(); } catch { /* already aborting */ }
            return;
          }
          // store.put can throw synchronously (a quota error, a store that is gone) and that throw would
          // escape the request callback as an uncaught exception: the caller would never see its own
          // failure message, and the transaction would be left to abort on its own. Inside the try it
          // aborts the transaction and rejects with the error the caller can explain.
          let put: IDBRequest;
          try {
            put = store.put({ key, value: next });
          } catch (err) {
            failure = err;
            try { tx.abort(); } catch { /* already aborting */ }
            return;
          }
          put.onerror = () => { failure = put.error; };
        };
      }),
  );
}
