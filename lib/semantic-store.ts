import { openDb, refuseWrite, SEMANTIC_STORE } from "./store";
import type { EmbeddingConfig, EmbeddingProvider } from "./embedding-providers";

export type SemanticMeta = {
  space: string; id: ""; generation: string; approval: string; indexed?: true; provider: EmbeddingProvider; model: string;
  /** Only present when explicitly remembered. Not part of workspace export/backup. */
  apiKey?: string;
};
export type SemanticVector = { start: number; end: number; headings: string[]; vector: Int8Array; norm: number };
export type SemanticNote = {
  space: string; id: string; generation: string; updated: number; signature: string;
  total: number; chunks: SemanticVector[];
};
export type SemanticSnapshot = { meta: SemanticMeta | null; notes: Map<string, SemanticNote> };

export const blankSemantic = (): SemanticSnapshot => ({ meta: null, notes: new Map() });

export async function readSemantic(space: string): Promise<SemanticSnapshot> {
  const db = await openDb();
  return new Promise((resolve, reject) => {
    const out = blankSemantic();
    const tx = db.transaction(SEMANTIC_STORE, "readonly");
    const req = tx.objectStore(SEMANTIC_STORE).index("space").getAll(IDBKeyRange.only(space));
    req.onsuccess = () => {
      for (const row of req.result as (SemanticMeta | SemanticNote)[]) {
        if (row.id === "") out.meta = row as SemanticMeta;
        else out.notes.set(row.id, row as SemanticNote);
      }
    };
    tx.oncomplete = () => resolve(out);
    tx.onabort = () => reject(tx.error ?? new Error("Couldn't read the semantic index."));
  });
}

/** Read only the approval, not the vectors, between batches. */
export async function readSemanticMeta(space: string): Promise<SemanticMeta | null> {
  const db = await openDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(SEMANTIC_STORE, "readonly");
    const req = tx.objectStore(SEMANTIC_STORE).get([space, ""]);
    tx.oncomplete = () => resolve(req.result ?? null);
    tx.onabort = () => reject(tx.error ?? new Error("Couldn't read the semantic settings."));
  });
}

function writeSemantic(change: (store: IDBObjectStore, tx: IDBTransaction) => void, duringPurge = false): Promise<void> {
  if (!duringPurge) refuseWrite();
  return openDb().then((db) => new Promise<void>((resolve, reject) => {
    if (!duringPurge) refuseWrite();
    const tx = db.transaction(SEMANTIC_STORE, "readwrite");
    tx.oncomplete = () => resolve();
    tx.onabort = () => reject(tx.error ?? new Error("The semantic index changed or the write couldn't finish."));
    change(tx.objectStore(SEMANTIC_STORE), tx);
  }));
}

const spaceRange = (space: string) => IDBKeyRange.bound([space], [space, []], true, true);

/** Change config atomically. `expected` guards against overwriting another tab's opt-out or change. */
export async function approveSemantic(space: string, config: EmbeddingConfig, remember: boolean, expected: string | null) {
  let next: SemanticMeta;
  await writeSemantic((store, tx) => {
    const req = store.get([space, ""]);
    req.onsuccess = () => {
      const before = (req.result ?? null) as SemanticMeta | null;
      if ((before?.approval ?? null) !== expected) { tx.abort(); return; }
      const sameModel = before?.provider === config.provider && before.model === config.model;
      next = { space, id: "", generation: sameModel ? before.generation : crypto.randomUUID(),
        approval: crypto.randomUUID(), ...(sameModel && before.indexed ? { indexed: true } : {}), provider: config.provider, model: config.model, ...(remember ? { apiKey: config.apiKey } : {}) };
      if (!sameModel) store.delete(spaceRange(space));
      store.put(next);
    };
  });
  return next!;
}

/** Save an entire completed batch atomically, including partial-note progress. */
export function commitSemanticBatch(meta: SemanticMeta, rows: SemanticNote[], remove: string[] = []): Promise<void> {
  return writeSemantic((store, tx) => {
    const req = store.get([meta.space, ""]);
    req.onsuccess = () => {
      if (req.result?.approval !== meta.approval) { tx.abort(); return; }
      if (!req.result.indexed && rows.some((row) => row.chunks.length)) store.put({ ...req.result, indexed: true });
      for (const id of remove) store.delete([meta.space, id]);
      for (const row of rows) store.put(row);
    };
  });
}

export async function clearSemantic(space?: string): Promise<void> {
  await writeSemantic((store) => { if (space === undefined) store.clear(); else store.delete(spaceRange(space)); }, space === undefined);
}

export async function countSemanticRows(): Promise<number> {
  const db = await openDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(SEMANTIC_STORE, "readonly");
    const req = tx.objectStore(SEMANTIC_STORE).count();
    tx.oncomplete = () => resolve(req.result);
    tx.onabort = () => reject(tx.error ?? new Error("Couldn't verify the semantic index was erased."));
  });
}
