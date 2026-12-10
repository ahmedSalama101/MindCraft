/** Browser globals the app's library code needs, for tests: IndexedDB, localStorage and blob URLs.
 *  jsdom provides the DOM; fake-indexeddb provides the database; blob URLs are stubbed because jsdom
 *  has no object-URL store and the tests only care which id a reference resolves to. */
import "fake-indexeddb/auto";

export class MemoryStorage {
  private data = new Map<string, string>();
  get length() {
    return this.data.size;
  }
  key(i: number) {
    return Array.from(this.data.keys())[i] ?? null;
  }
  getItem(key: string) {
    return this.data.has(key) ? (this.data.get(key) as string) : null;
  }
  setItem(key: string, value: string) {
    this.data.set(key, String(value));
  }
  removeItem(key: string) {
    this.data.delete(key);
  }
  clear() {
    this.data.clear();
  }
}

if (typeof URL.createObjectURL !== "function") {
  let seq = 0;
  (URL as unknown as { createObjectURL: (b: Blob) => string }).createObjectURL = () => `blob:mindcraft-test/${++seq}`;
  (URL as unknown as { revokeObjectURL: (u: string) => void }).revokeObjectURL = () => {};
}

if (typeof globalThis.crypto?.randomUUID !== "function") {
  let n = 0;
  Object.defineProperty(globalThis.crypto ?? (globalThis as unknown as { crypto: object }), "randomUUID", {
    value: () => `0000000${++n}-0000-4000-8000-000000000000`.replace(/[^a-f0-9-]/g, "0"),
    configurable: true,
  });
}

/** jsdom has no layout, so a Range has no rectangles. CodeMirror measures the text it draws with
 *  `getClientRects`, and a Range without it throws the moment the surface mounts - which is what turned the
 *  whole editor into a crash in every test that opens a note once CodeMirror became the only surface. An
 *  empty rectangle is a lie about geometry, but it is the smallest one that lets the editor mount; nothing
 *  here asserts where a caret is on screen. */
if (typeof Range !== "undefined") {
  const proto = Range.prototype as unknown as Record<string, unknown>;
  if (typeof proto.getClientRects !== "function") {
    proto.getClientRects = () => Object.assign([] as unknown[], { item: () => null });
  }
  if (typeof proto.getBoundingClientRect !== "function") {
    proto.getBoundingClientRect = () => ({
      x: 0, y: 0, top: 0, left: 0, right: 0, bottom: 0, width: 0, height: 0,
      toJSON: () => ({}),
    });
  }
}
