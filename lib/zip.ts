/** Reading a .zip on a phone, for one job: an Obsidian vault that the person compressed in Files.
 *
 *  No dependency and no whole-file read. The index is read from the tail of the file, and each entry's bytes
 *  are sliced out and inflated as a stream, one entry at a time. On a phone that is the difference between a
 *  thousand-note vault opening and the tab being killed for memory: nothing here ever holds the archive, and
 *  an entry's bytes become a Blob without passing through a JS string.
 *
 *  Inflate is the browser's own `DecompressionStream("deflate-raw")`. Where that is missing the person is
 *  told plainly and offered the folder picker, rather than left on a spinner.
 */

export type ZipEntry = {
  /** The path inside the archive, `/` separated, as the archive wrote it. */
  name: string;
  /** 0 stored, 8 deflated. Anything else is refused by name when it is read. */
  method: number;
  /** Bytes before compression, as the index claims them. */
  size: number;
  compressedSize: number;
  /** Offset of the local header from the start of the file. */
  offset: number;
  /** Last-modified time from the index, when it reads as a real date. */
  mtime?: number;
  dir: boolean;
};

/** What one archive may hold. A notebook past these is not something a phone will import, and saying so
 *  before reading is better than failing halfway through with a full database. */
export const ZIP_LIMITS = {
  entries: 20_000,
  /** One entry, uncompressed. */
  entryBytes: 64 * 1024 * 1024,
} as const;

export class ZipError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ZipError";
  }
}

const EOCD = 0x06054b50;
const CDIR = 0x02014b50;
const LOCAL = 0x04034b50;

/** Whether this browser can inflate at all. Checked before the picker is offered, so the answer is a
 *  sentence rather than a failed import. */
export const inflateSupported = () => typeof DecompressionStream === "function";

/** The DOS date and time the index records, as milliseconds. The archive stores local wall-clock time with
 *  no zone, so it is read back as local time, which is what the person would call that note's date. */
function dosTime(date: number, time: number): number | undefined {
  const y = 1980 + ((date >> 9) & 0x7f);
  const mo = ((date >> 5) & 0x0f) - 1;
  const d = date & 0x1f;
  const h = (time >> 11) & 0x1f;
  const mi = (time >> 5) & 0x3f;
  const s = (time & 0x1f) * 2;
  if (mo < 0 || mo > 11 || d < 1 || d > 31) return undefined;
  const t = new Date(y, mo, d, h, mi, s).getTime();
  return Number.isFinite(t) && t > 0 ? t : undefined;
}

/** Every entry in the archive, from its central directory. */
export async function readZipDirectory(file: Blob): Promise<ZipEntry[]> {
  if (file.size < 22) throw new ZipError("That file is too small to be a zip.");
  // The end-of-index record sits at the end, after a comment of up to 65,535 bytes.
  const tailLen = Math.min(file.size, 66_000);
  const tailStart = file.size - tailLen;
  const tail = new DataView(await file.slice(tailStart).arrayBuffer());
  let at = -1;
  for (let i = tail.byteLength - 22; i >= 0; i--) {
    if (tail.getUint32(i, true) === EOCD) {
      at = i;
      break;
    }
  }
  if (at < 0) throw new ZipError("That file is not a zip this app can read. On Android, compress the vault folder with Files, then pick the .zip it makes.");
  const count = tail.getUint16(at + 10, true);
  const cdSize = tail.getUint32(at + 12, true);
  const cdOffset = tail.getUint32(at + 16, true);
  if (count === 0xffff || cdSize === 0xffffffff || cdOffset === 0xffffffff) {
    throw new ZipError("That zip is larger than this app will open on a phone. Compress the vault in parts, or import a smaller folder.");
  }
  if (count > ZIP_LIMITS.entries) {
    throw new ZipError(`That zip holds ${count.toLocaleString()} files, more than the ${ZIP_LIMITS.entries.toLocaleString()} this app will open on a phone.`);
  }
  if (cdOffset + cdSize > file.size) throw new ZipError("That zip is damaged: its index points past the end of the file.");
  const dir = new DataView(await file.slice(cdOffset, cdOffset + cdSize).arrayBuffer());
  const dec = new TextDecoder();
  const entries: ZipEntry[] = [];
  let p = 0;
  for (let i = 0; i < count; i++) {
    if (p + 46 > dir.byteLength || dir.getUint32(p, true) !== CDIR) throw new ZipError("That zip is damaged: its index does not read as a zip index.");
    const method = dir.getUint16(p + 10, true);
    const time = dir.getUint16(p + 12, true);
    const date = dir.getUint16(p + 14, true);
    const compressedSize = dir.getUint32(p + 20, true);
    const size = dir.getUint32(p + 24, true);
    const nameLen = dir.getUint16(p + 28, true);
    const extraLen = dir.getUint16(p + 30, true);
    const commentLen = dir.getUint16(p + 32, true);
    const offset = dir.getUint32(p + 42, true);
    if (p + 46 + nameLen > dir.byteLength) throw new ZipError("That zip is damaged: an entry's name runs past its index.");
    const name = dec.decode(new Uint8Array(dir.buffer, dir.byteOffset + p + 46, nameLen));
    p += 46 + nameLen + extraLen + commentLen;
    entries.push(
      name.endsWith("/")
        ? { name, method, size, compressedSize, offset, dir: true }
        : { name, method, size, compressedSize, offset, dir: false, mtime: dosTime(date, time) },
    );
  }
  return entries;
}

/** One entry's bytes, inflated. Stored and deflated entries are the only two the app accepts: anything else
 *  is named rather than guessed at. */
export async function readZipEntry(file: Blob, entry: ZipEntry): Promise<Blob> {
  const head = new DataView(await file.slice(entry.offset, entry.offset + 30).arrayBuffer());
  if (head.byteLength < 30 || head.getUint32(0, true) !== LOCAL) throw new ZipError(`“${entry.name}” could not be read from the zip.`);
  const nameLen = head.getUint16(26, true);
  const extraLen = head.getUint16(28, true);
  const start = entry.offset + 30 + nameLen + extraLen;
  if (start + entry.compressedSize > file.size) throw new ZipError(`“${entry.name}” runs past the end of the zip.`);
  const raw = file.slice(start, start + entry.compressedSize);
  if (entry.method === 0) {
    if (raw.size > ZIP_LIMITS.entryBytes) throw new ZipError(`“${entry.name}” is larger than this app will open on a phone.`);
    return raw;
  }
  if (entry.method !== 8) throw new ZipError(`“${entry.name}” is compressed in a way this app cannot open.`);
  if (!inflateSupported()) throw new ZipError("This browser cannot unpack a zip. Update it, or choose the vault folder instead.");
  const stream = raw.stream().pipeThrough(new DecompressionStream("deflate-raw"));
  const blob = await collect(stream);
  // The index's claim is checked against what came out, so a zip that inflates to gigabytes is stopped here
  // rather than by the device running out of room.
  if (blob.size > ZIP_LIMITS.entryBytes) throw new ZipError(`“${entry.name}” unpacks to more than this app will open on a phone.`);
  return blob;
}

/** A stream's bytes as a Blob. Written out rather than `new Response(stream).blob()` so the reader depends on
 *  nothing but the streams API: one entry's chunks are collected, and the entry is never a string. */
async function collect(stream: ReadableStream<Uint8Array>): Promise<Blob> {
  const parts: BlobPart[] = [];
  const reader = stream.getReader();
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    if (value) parts.push(value as unknown as BlobPart);
  }
  return new Blob(parts);
}

export async function readZipText(file: Blob, entry: ZipEntry): Promise<string> {
  return (await readZipEntry(file, entry)).text();
}

/* ---------------------------------------------------------------- writing */

/** A file to write into an archive. Stored, not deflated: the notes are text and the browser's own
 *  `CompressionStream` exists, but a stored archive is read by every tool including this app's own reader, and
 *  an export whose bytes cannot be read back is worse than a larger file. */
export type ZipFile = { path: string; bytes: Uint8Array<ArrayBuffer> };

const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let i = 0; i < 256; i++) {
    let c = i;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    table[i] = c >>> 0;
  }
  return table;
})();

/** The CRC-32 the zip index records, which is how a reader knows the entry survived. */
export function crc32(bytes: Uint8Array<ArrayBuffer>): number {
  let c = 0xffffffff;
  for (let i = 0; i < bytes.length; i++) c = CRC_TABLE[(c ^ bytes[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

/** A .zip of the given files, in the order given, stored uncompressed.
 *
 *  This is the writer for the export that mirrors the importer: a note is a file, a folder is a directory, and
 *  the archive is something Files, Obsidian and this app can all open. */
export function writeZip(files: readonly ZipFile[], now = new Date()): Blob {
  const encoder = new TextEncoder();
  const chunks: Uint8Array<ArrayBuffer>[] = [];
  const central: Uint8Array<ArrayBuffer>[] = [];
  let offset = 0;
  // The index stores DOS local time, so a note keeps the day it was exported on.
  const dosDate = ((now.getFullYear() - 1980) << 9) | ((now.getMonth() + 1) << 5) | now.getDate();
  const dosClock = (now.getHours() << 11) | (now.getMinutes() << 5) | Math.floor(now.getSeconds() / 2);
  for (const file of files) {
    const name = encoder.encode(file.path);
    const crc = crc32(file.bytes);
    const local = new Uint8Array(30 + name.length);
    const lv = new DataView(local.buffer);
    lv.setUint32(0, LOCAL, true);
    lv.setUint16(4, 20, true);          // version needed
    lv.setUint16(6, 0x0800, true);      // UTF-8 names, no encryption
    lv.setUint16(8, 0, true);           // stored
    lv.setUint16(10, dosClock, true);
    lv.setUint16(12, dosDate, true);
    lv.setUint32(14, crc, true);
    lv.setUint32(18, file.bytes.length, true);
    lv.setUint32(22, file.bytes.length, true);
    lv.setUint16(26, name.length, true);
    lv.setUint16(28, 0, true);
    local.set(name, 30);
    chunks.push(local, file.bytes);

    const head = new Uint8Array(46 + name.length);
    const cv = new DataView(head.buffer);
    cv.setUint32(0, CDIR, true);
    cv.setUint16(4, 20, true);          // version made by
    cv.setUint16(6, 20, true);          // version needed
    cv.setUint16(8, 0x0800, true);
    cv.setUint16(10, 0, true);
    cv.setUint16(12, dosClock, true);
    cv.setUint16(14, dosDate, true);
    cv.setUint32(16, crc, true);
    cv.setUint32(20, file.bytes.length, true);
    cv.setUint32(24, file.bytes.length, true);
    cv.setUint16(28, name.length, true);
    cv.setUint16(30, 0, true);          // extra
    cv.setUint16(32, 0, true);          // comment
    cv.setUint16(34, 0, true);          // disk
    cv.setUint16(36, 0, true);          // internal attrs
    cv.setUint32(38, 0, true);          // external attrs
    cv.setUint32(42, offset, true);
    head.set(name, 46);
    central.push(head);
    offset += local.length + file.bytes.length;
  }
  const centralSize = central.reduce((n, c) => n + c.length, 0);
  const end = new Uint8Array(22);
  const ev = new DataView(end.buffer);
  ev.setUint32(0, EOCD, true);
  ev.setUint16(8, files.length, true);
  ev.setUint16(10, files.length, true);
  ev.setUint32(12, centralSize, true);
  ev.setUint32(16, offset, true);
  return new Blob([...chunks, ...central, end], { type: "application/zip" });
}
