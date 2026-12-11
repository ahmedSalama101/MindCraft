/** Builds the vault the import is measured on: a notebook shaped like Ahmed's own.
 *
 *  Written here rather than kept as a binary, because the shape is the test. It has Arabic folders and note
 *  names, nested folders, frontmatter, wiki links that resolve and some that do not, pictures referenced both
 *  as `![[name.png]]` and as `![](path)`, a canvas file, plugin and trash folders, two notes with the same
 *  name in different folders, a note past the note size limit, and a file past the attachment size limit.
 *
 *  Usage: node scripts/make-vault-fixture.mjs [outPath] [noteCount]
 */
import { deflateRawSync, deflateSync } from "node:zlib";
import { writeFileSync, mkdirSync } from "node:fs";
import { dirname } from "node:path";

const OUT = process.argv[2] ?? "e2e/fixtures/vault.zip";
const NOTE_COUNT = Number(process.argv[3] ?? 140);

/** A real PNG, so a note that shows it is showing a picture and not a broken icon. */
function png(size, hue) {
  const crcTable = Array.from({ length: 256 }, (_, n) => {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    return c >>> 0;
  });
  const crc = (buf) => {
    let c = 0xffffffff;
    for (const b of buf) c = crcTable[(c ^ b) & 0xff] ^ (c >>> 8);
    return (c ^ 0xffffffff) >>> 0;
  };
  const chunk = (type, data) => {
    const len = Buffer.alloc(4);
    len.writeUInt32BE(data.length);
    const body = Buffer.concat([Buffer.from(type, "ascii"), data]);
    const c = Buffer.alloc(4);
    c.writeUInt32BE(crc(body));
    return Buffer.concat([len, body, c]);
  };
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(size, 0);
  ihdr.writeUInt32BE(size, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 2; // truecolour
  const rows = [];
  for (let y = 0; y < size; y++) {
    const row = Buffer.alloc(1 + size * 3);
    for (let x = 0; x < size; x++) {
      row[1 + x * 3] = (hue + x * 3) % 256;
      row[2 + x * 3] = (hue + y * 3) % 256;
      row[3 + x * 3] = (hue * 2 + x + y) % 256;
    }
    rows.push(row);
  }
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk("IHDR", ihdr),
    chunk("IDAT", deflateSync(Buffer.concat(rows))),
    chunk("IEND", Buffer.alloc(0)),
  ]);
}

/** CRC-32, because a zip that a phone's own tools also open has to be a real zip. */
const crcTable = Array.from({ length: 256 }, (_, n) => {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c >>> 0;
});
const crc32 = (buf) => {
  let c = 0xffffffff;
  for (const b of buf) c = crcTable[(c ^ b) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
};

const files = [];
const add = (name, data, store = false) => files.push({ name, data: Buffer.isBuffer(data) ? data : Buffer.from(data, "utf8"), store });

// --- Pictures, referenced from notes -------------------------------------------------------------
const pictures = [
  "Attachments/صورة-الحديقة.png",
  "Attachments/diagram.png",
  "Attachments/خريطة-المشروع.png",
  "Attachments/screenshot 1.png",
];
pictures.forEach((name, i) => add(name, png(64, 40 + i * 50)));

// --- A file past the attachment limit, and a note past the note limit ------------------------------
// A photo-sized file that the old 10 MB limit would have refused and the vault's 50 MB limit takes.
add("Attachments/photo-panorama.jpg", Buffer.alloc(12 * 1024 * 1024, 9));
// And one past the vault's own limit, which must be named in the sheet rather than stored.
add("Attachments/lecture.mp4", Buffer.alloc(60 * 1024 * 1024, 7));
add("Archive/very long note.md", `# Very long note\n\n${"x".repeat(2_000_001)}`);

// --- The notes -----------------------------------------------------------------------------------
const folders = ["ملاحظات/يوميات", "ملاحظات/أفكار", "Projects", "Projects/Archive", "Books", "Inbox"];
const arabicWords = ["فكرة", "مشروع", "خطة", "مراجعة", "قراءة", "ملاحظة", "درس", "بحث"];
/** A note's name, by the rule the notes below are written with: every third note is Arabic. The links have to
 *  use the same rule, or the vault would be a notebook of links that go nowhere. */
const titleOf = (i) => (i % 3 === 0 ? `${arabicWords[i % arabicWords.length]} ${i + 1}` : `Note ${i + 1}`);
for (let i = 0; i < NOTE_COUNT; i++) {
  const folder = folders[i % folders.length];
  const arabic = i % 3 === 0;
  const title = titleOf(i);
  // Two links that resolve, and one that does not: a real vault always has a few.
  const links = [`[[${titleOf((i + 3) % NOTE_COUNT)}]]`, `[[${titleOf((i + 11) % NOTE_COUNT)}]]`, "[[Nowhere at all]]"];
  const body = [
    "---",
    `tags: [${i % 2 ? "work" : "personal"}, import-test]`,
    `created: 2026-11-${String((i % 28) + 1).padStart(2, "0")}`,
    "---",
    "",
    `# ${title}`,
    "",
    arabic
      ? `هذه ملاحظة عربية كاملة، مكتوبة من اليمين إلى اليسار، مع رابط إلى ${links[0]} ورابط آخر إلى ${links[1]}، ورابط لا وجود له ${links[2]}.`
      : `A note with links to ${links[0]} and ${links[1]}, and one that goes nowhere: ${links[2]}.`,
    "",
    i % 4 === 0 ? "![[diagram.png]]" : "",
    i % 7 === 0 ? "![](Attachments/صورة-الحديقة.png)" : "",
    i % 5 === 0 ? "> [!note] Callout\n> A callout that Obsidian writes and this app already draws." : "",
    i % 9 === 0 ? "```dataview\nTABLE file.mtime FROM #work\n```" : "",
    "",
    `- ${arabic ? "بند أول" : "first item"}`,
    `- ${arabic ? "بند ثان" : "second item"}`,
    "",
    "x".repeat(600 + (i % 5) * 200),
    "",
  ].join("\n");
  add(`${folder}/${title}.md`, body);
}

// Two notes with the same name in different folders: the collision the import must suffix, not overwrite.
add("Projects/Roadmap.md", "# Roadmap\n\n- ship the importer\n- then the clips\n");
add("Projects/Archive/Roadmap.md", "# Roadmap\n\nAn older roadmap with the same name.\n");

// --- What must be counted and left behind ---------------------------------------------------------
add("Boards/Map.canvas", JSON.stringify({ nodes: [], edges: [] }));
add(".obsidian/app.json", JSON.stringify({ legacyEditor: false }));
add(".obsidian/plugins/dataview/main.js", "// a plugin\n");
add(".trash/Deleted thought.md", "# Deleted thought\n");

// --- The archive ----------------------------------------------------------------------------------
const locals = [];
const centrals = [];
let offset = 0;
for (const f of files) {
  const name = Buffer.from(f.name, "utf8");
  const data = f.store ? f.data : deflateRawSync(f.data);
  const method = f.store ? 0 : 8;
  const local = Buffer.alloc(30 + name.length + data.length);
  local.writeUInt32LE(0x04034b50, 0);
  local.writeUInt16LE(20, 4);
  local.writeUInt16LE(0x0800, 6); // UTF-8 names
  local.writeUInt16LE(method, 8);
  local.writeUInt16LE(0, 10);
  local.writeUInt16LE(0x5021, 10); // a fixed DOS time, so the fixture is byte-identical every run
  local.writeUInt16LE(0x5a4b, 12);
  local.writeUInt32LE(crc32(f.data), 14);
  local.writeUInt32LE(data.length, 18);
  local.writeUInt32LE(f.data.length, 22);
  local.writeUInt16LE(name.length, 26);
  local.writeUInt16LE(0, 28);
  name.copy(local, 30);
  data.copy(local, 30 + name.length);
  locals.push(local);

  const central = Buffer.alloc(46 + name.length);
  central.writeUInt32LE(0x02014b50, 0);
  central.writeUInt16LE(20, 4);
  central.writeUInt16LE(20, 6);
  central.writeUInt16LE(0x0800, 8);
  central.writeUInt16LE(method, 10);
  central.writeUInt16LE(0, 12);
  central.writeUInt16LE(0x5021, 14);
  central.writeUInt16LE(0x5a4b, 16);
  central.writeUInt32LE(crc32(f.data), 16);
  central.writeUInt32LE(data.length, 20);
  central.writeUInt32LE(f.data.length, 24);
  central.writeUInt16LE(name.length, 28);
  central.writeUInt32LE(offset, 42);
  name.copy(central, 46);
  centrals.push(central);
  offset += local.length;
}

const cd = Buffer.concat(centrals);
const end = Buffer.alloc(22);
end.writeUInt32LE(0x06054b50, 0);
end.writeUInt16LE(files.length, 8);
end.writeUInt16LE(files.length, 10);
end.writeUInt32LE(cd.length, 12);
end.writeUInt32LE(offset, 16);
const zip = Buffer.concat([...locals, cd, end]);
mkdirSync(dirname(OUT), { recursive: true });
writeFileSync(OUT, zip);
const notes = files.filter((f) => f.name.endsWith(".md")).length;
console.log(`${OUT}: ${files.length} entries, ${notes} notes, ${pictures.length} pictures, ${(zip.length / 1024).toFixed(0)} KB`);
