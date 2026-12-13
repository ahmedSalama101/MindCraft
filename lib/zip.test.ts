import { describe, expect, it } from "vitest";
import { deflateRawSync } from "node:zlib";
import { Blob as NodeBlob } from "node:buffer";
import { DecompressionStream as NodeDecompressionStream } from "node:stream/web";
import { readZipDirectory, readZipEntry, readZipText, ZipError } from "./zip";

/** A zip written here, so the reader is tested against real archive bytes and not against itself. Entries
 *  are stored or deflated, and a name with Arabic letters goes through the UTF-8 path the vault will use. */
function makeZip(files: { name: string; text: string; store?: boolean }[]): Blob {
  const enc = new TextEncoder();
  const locals: Uint8Array[] = [];
  const centrals: Uint8Array[] = [];
  let offset = 0;
  for (const f of files) {
    const name = enc.encode(f.name);
    const raw = enc.encode(f.text);
    const data = f.store ? raw : new Uint8Array(deflateRawSync(raw));
    const method = f.store ? 0 : 8;
    const local = new Uint8Array(30 + name.length + data.length);
    const lv = new DataView(local.buffer);
    lv.setUint32(0, 0x04034b50, true);
    lv.setUint16(8, method, true);
    lv.setUint32(18, data.length, true);
    lv.setUint32(22, raw.length, true);
    lv.setUint16(26, name.length, true);
    local.set(name, 30);
    local.set(data, 30 + name.length);
    locals.push(local);

    const central = new Uint8Array(46 + name.length);
    const cv = new DataView(central.buffer);
    cv.setUint32(0, 0x02014b50, true);
    cv.setUint16(10, method, true);
    cv.setUint32(20, data.length, true);
    cv.setUint32(24, raw.length, true);
    cv.setUint16(28, name.length, true);
    cv.setUint32(42, offset, true);
    central.set(name, 46);
    centrals.push(central);
    offset += local.length;
  }
  const cdSize = centrals.reduce((n, c) => n + c.length, 0);
  const end = new Uint8Array(22);
  const ev = new DataView(end.buffer);
  ev.setUint32(0, 0x06054b50, true);
  ev.setUint16(8, files.length, true);
  ev.setUint16(10, files.length, true);
  ev.setUint32(12, cdSize, true);
  ev.setUint32(16, offset, true);
  return new NodeBlob([...locals, ...centrals, end]) as unknown as Blob;
}

const g = globalThis as unknown as { DecompressionStream?: unknown };
if (!g.DecompressionStream) g.DecompressionStream = NodeDecompressionStream;

describe("reading a zip without holding it", () => {
  it("lists every entry with its size and method", async () => {
    const zip = makeZip([
      { name: "Notes/Ideas.md", text: "# Ideas\n\none" },
      { name: "photo.png", text: "not really a png", store: true },
    ]);
    const entries = await readZipDirectory(zip);
    expect(entries.map((e) => e.name)).toEqual(["Notes/Ideas.md", "photo.png"]);
    expect(entries[0].method).toBe(8);
    expect(entries[1].method).toBe(0);
  });

  it("inflates a deflated entry and reads a stored one", async () => {
    const zip = makeZip([
      { name: "a.md", text: "مرحبا بالعالم" },
      { name: "b.txt", text: "plain", store: true },
    ]);
    const [a, b] = await readZipDirectory(zip);
    expect(await readZipText(zip, a)).toBe("مرحبا بالعالم");
    expect(await readZipText(zip, b)).toBe("plain");
  });

  it("keeps an Arabic path exactly as the archive wrote it", async () => {
    const zip = makeZip([{ name: "ملاحظات/يوميات/الاثنين.md", text: "x" }]);
    const [entry] = await readZipDirectory(zip);
    expect(entry.name).toBe("ملاحظات/يوميات/الاثنين.md");
  });

  it("reads one entry's bytes as a Blob of the same size", async () => {
    const zip = makeZip([{ name: "pic.png", text: "0123456789" }]);
    const [entry] = await readZipDirectory(zip);
    const blob = await readZipEntry(zip, entry);
    expect(blob.size).toBe(10);
  });

  it("refuses a file that is not a zip, by name", async () => {
    const notZip = new NodeBlob(["just some text that is not an archive at all"]) as unknown as Blob;
    await expect(readZipDirectory(notZip)).rejects.toBeInstanceOf(ZipError);
  });

  it("refuses a file too small to hold a zip index", async () => {
    await expect(readZipDirectory(new NodeBlob(["x"]) as unknown as Blob)).rejects.toBeInstanceOf(ZipError);
  });
});
