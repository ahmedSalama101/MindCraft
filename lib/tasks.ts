/** Ticking a task checkbox from the reader.
 *
 *  A checkbox in a rendered note is a box the browser drew from markup; the note is the source of truth, and
 *  the only thing a click may do is flip three characters of the note's own text. The renderer puts the
 *  offset of that `[` on the box (`data-task`), so the click does not have to guess which line it was: it
 *  checks that the text at that offset really is a task marker in a list item and writes the flip, or
 *  refuses and leaves the note alone.
 *
 *  Refusing is the important half. A rendered note can be a frame behind the text it came from, and a click
 *  that lands on a link's brackets or on a paragraph must not turn into an edit nobody asked for.
 */

/** The three characters of a task marker, and which of them says it is ticked. */
export const TASK_MARKER = /^\[([ xX])\]/;

/** Whether the marker at `offset` sits at the start of a list item, which is what makes it a task rather
 *  than a link that happens to read `[x]`. The line may be indented, and it may be inside a quote. */
function startsAListItem(content: string, offset: number): boolean {
  const head = content.slice(0, offset).replace(/[ \t]+$/, "");
  return /(?:^|\n)[ \t]*(?:>[ \t]*)*(?:[-*+]|\d+[.)])$/.test(head);
}

/** The note with the task marker at `offset` flipped, or null when that offset is not a task marker.
 *
 *  `offset` is the index of the `[`, which is what `data-task` carries. A ticked task becomes `[ ]` and an
 *  empty one becomes `[x]`; `[X]` counts as ticked, so a note written by hand with a capital is read the way
 *  it looks. Nothing else in the note is touched. */
export function toggleTaskAt(content: string, offset: number): string | null {
  if (!Number.isInteger(offset) || offset < 0 || offset > content.length - 3) return null;
  const marker = TASK_MARKER.exec(content.slice(offset, offset + 3));
  if (!marker) return null;
  if (!startsAListItem(content, offset)) return null;
  const flipped = marker[1] === " " ? "x" : " ";
  return content.slice(0, offset) + `[${flipped}]` + content.slice(offset + 3);
}
