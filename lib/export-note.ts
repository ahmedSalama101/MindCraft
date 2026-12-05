import type { Note } from "./notes";
import { safeFileName } from "./notes";

/** Save one note to the device as a .md file.
 *
 *  One implementation, used by the editor's menu and by the note menu in the sidebar, so an export from
 *  either place produces the same bytes and the same filename. It touches no note state: exporting is a
 *  read, and it is deliberately not a command, so it never enters the undo history. */
export function downloadNote(note: Pick<Note, "title" | "content">) {
  const blob = new Blob([note.content], { type: "text/markdown" });
  const a = document.createElement("a");
  a.href = URL.createObjectURL(blob);
  a.download = `${safeFileName(note.title)}.md`;
  a.click();
  URL.revokeObjectURL(a.href);
}
