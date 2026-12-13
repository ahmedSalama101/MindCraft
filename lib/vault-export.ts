/** Out of the app the way the vault came in: one .md file per note, in its folder.
 *
 *  The importer reads an Obsidian vault; this is its inverse, and it exists because the ways out until now were
 *  a JSON backup, one note as .md, and one flattened markdown blob per folder - none of which gives back the
 *  folder tree. A notes app that can read your vault but cannot hand it back is a one-way door, and the person
 *  who notices is the one leaving.
 *
 *  The layout is the vault's own: `Projects/Launch.md`, `Projects/2026/Plan.md`, and notes with no folder at the
 *  top. Nothing is renamed to make the export tidier - a title that is not a legal filename is made safe the
 *  same way the single-note export already does it, and a collision is given a numbered name rather than
 *  overwriting a file, which is the one mistake an export must never make.
 */
import type { Note } from "./notes";
import { safeFileName } from "./notes";
import { writeZip } from "./zip";

export type ExportedFile = { path: string; text: string };

/** One note's path in the archive: its folder, its title as a filename, `.md`. */
export function exportPath(note: Pick<Note, "title" | "folder">, taken: Set<string> = new Set()): string {
  // Empty segments are dropped before they are made safe: safeFileName("") answers "note", which would put
  // every unfolded note inside a folder called note.
  const folder = note.folder.split("/").map((part) => part.trim()).filter(Boolean).map(safeFileName).join("/");
  const base = safeFileName(note.title.trim() || "Untitled");
  let name = folder ? `${folder}/${base}.md` : `${base}.md`;
  // Two notes can share a title in one folder only if something went wrong, but an export that overwrites a
  // file loses a note, so the second one gets a number.
  for (let n = 2; taken.has(name.toLowerCase()); n++) {
    name = folder ? `${folder}/${base} ${n}.md` : `${base} ${n}.md`;
  }
  taken.add(name.toLowerCase());
  return name;
}

/** The live notes, in folder order then title order, so two exports of the same notebook are the same bytes.
 *  Trashed notes are not exported: they are not in the notebook any more. */
function live(notes: readonly Note[]): Note[] {
  return notes
    .filter((n) => n.deletedAt === undefined)
    .slice()
    .sort((a, b) => (a.folder === b.folder ? a.title.localeCompare(b.title) : a.folder.localeCompare(b.folder)));
}

/** Every live note as a file, in that order. */
export function exportFiles(notes: readonly Note[]): ExportedFile[] {
  const taken = new Set<string>();
  return live(notes).map((n) => ({ path: exportPath(n, taken), text: n.content }));
}

/** A file a note points at, as the store knows it: an id and the name it arrived with. */
export type ExportedAttachment = { id: string; name: string };

/** Where an attachment goes in the archive, and the references in the notes pointed at it.
 *
 *  A note that references a file leaves with the file, and the reference is rewritten to the path it will have
 *  in the archive - `![shot](attach:abc123)` becomes `![shot](attachments/shot.png)`. That is the form the
 *  importer already reads, so the round trip is exact for pictures as well as for text: import the archive back
 *  and the picture is attached to the note again, under a new id.
 *
 *  Only the files a live note actually references are written. An orphan in the store is not part of the
 *  notebook, and an export that grows a folder of files no note points at is worse than one that is complete
 *  for what it contains.
 */
export function exportWithAttachments(
  notes: readonly Note[],
  attachments: readonly ExportedAttachment[],
): { files: ExportedFile[]; attachments: { id: string; path: string }[] } {
  const byId = new Map(attachments.map((a) => [a.id, a] as const));
  const taken = new Set<string>();
  const takenPaths = new Set<string>();
  const paths = new Map<string, string>();
  const used: { id: string; path: string }[] = [];
  const pathFor = (id: string) => {
    const known = paths.get(id);
    if (known) return known;
    const name = safeFileName(byId.get(id)?.name ?? id);
    const dot = name.lastIndexOf(".");
    const stem = dot > 0 ? name.slice(0, dot) : name;
    const ext = dot > 0 ? name.slice(dot) : "";
    let path = `attachments/${name}`;
    for (let n = 2; taken.has(path.toLowerCase()); n++) path = `attachments/${stem} ${n}${ext}`;
    taken.add(path.toLowerCase());
    paths.set(id, path);
    used.push({ id, path });
    return path;
  };
  // The same order exportFiles uses, so a file's path and its note's path are decided from one list.
  const ordered = live(notes);
  const files = ordered.map((note) => {
    const text = note.content
      // `![alt](attach:id)` and `[label](attach:id)` alike: the label is kept, the id becomes the path.
      .replace(/(!?\[[^\]\n]*\])\(\s*attach:([^\s)]+)\s*\)/g, (_m, label: string, id: string) =>
        byId.has(id) ? `${label}(${pathFor(id)})` : `${label}(attach:${id})`);
    return { path: exportPath(note, takenPaths), text };
  });
  return { files, attachments: used };
}

/** The archive the person downloads. Stored, not compressed: the reader in lib/zip.ts opens it, and so does
 *  anything else. */
export function exportZip(
  notes: readonly Note[],
  now = new Date(),
  attachmentBytes: readonly { path: string; bytes: Uint8Array<ArrayBuffer> }[] = [],
): Blob {
  const encoder = new TextEncoder();
  const { files } = exportWithAttachments(notes, []);
  return writeZip([...files.map((f) => ({ path: f.path, bytes: encoder.encode(f.text) })), ...attachmentBytes], now);
}

