/** Where a command writes when the note's surface has no caret of its own yet.
 *
 *  Every control on the island - Bold, a heading level, Image, the slash menu's own insert - acts on "the
 *  caret", and on the old block editor there always was one: a real textarea, focused or not, kept a
 *  selection, and the caret sat at 0 in a note nobody had touched yet. That 0 was the bug: pressing Bold
 *  before typing put `**bold**` on line one of a note being written three paragraphs down (the audit's T1,
 *  T14 and T15).
 *
 *  CodeMirror is honest about this. It reports a selection only once someone has put one there, so "no
 *  caret" is a real state the app can tell apart from "caret at 0" - and that difference is all this needs:
 *  a command with no caret goes to the end of the note, where a writer who has not typed yet is about to
 *  continue, and never back to the top.
 *
 *  Pure, so the rule is a value a test can check instead of something only a browser can show.
 */
export type Caret = { start: number; end: number };

export function commandCaret(last: Caret | null, docLength: number): Caret {
  if (last) return last;
  const end = Math.max(0, docLength);
  return { start: end, end };
}
