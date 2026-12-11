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

/** Every live note as a file, in folder order then title order, so two exports of the same notebook are the
 *  same bytes. Trashed notes are not exported: they are not in the notebook any more. */
export function exportFiles(notes: readonly Note[]): ExportedFile[] {
  const taken = new Set<string>();
  return notes
    .filter((n) => n.deletedAt === undefined)
    .slice()
    .sort((a, b) => (a.folder === b.folder ? a.title.localeCompare(b.title) : a.folder.localeCompare(b.folder)))
    .map((n) => ({ path: exportPath(n, taken), text: n.content }));
}

/** The archive the person downloads. Stored, not compressed: the reader in lib/zip.ts opens it, and so does
 *  anything else. */
export function exportZip(notes: readonly Note[], now = new Date()): Blob {
  const encoder = new TextEncoder();
  return writeZip(exportFiles(notes).map((f) => ({ path: f.path, bytes: encoder.encode(f.text) })), now);
}

