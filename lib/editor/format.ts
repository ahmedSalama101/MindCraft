/** Wrapping a selection in a mark, and taking that mark back off.
 *
 *  The two keystrokes that carry over from the old editor are the ones people already press: Mod-b and
 *  Mod-i. They were in the binding table with no handler behind them, so nothing happened; here they act on
 *  the surface's own selection and land as one CodeMirror transaction, which means one undo takes the mark
 *  off again.
 *
 *  Pure, over the note string, so the rules can be tested without a DOM: a selection is wrapped, an empty
 *  selection leaves the caret between the two marks, and a selection that is already wrapped loses its marks
 *  instead of gaining a second pair.
 */

export type Wrapped = {
  /** The whole text after the change. */
  text: string;
  /** The range the change replaced, in the text as it was before. */
  from: number;
  to: number;
  /** The selection to leave behind, in the text as it is after. */
  start: number;
  end: number;
};

export function wrapMark(text: string, from: number, to: number, mark: string): Wrapped {
  const start = Math.max(0, Math.min(from, text.length));
  const end = Math.max(start, Math.min(to, text.length));
  const inner = text.slice(start, end);
  // A pair of marks around the selection counts as wrapping it only when neither of them is part of a longer
  // run of the same character: the `*` inside `**a**` is bold's mark, not italic's, so italicizing there adds
  // a pair instead of taking one away.
  const openAt = start - mark.length;
  const already = openAt >= 0
    && text.slice(openAt, start) === mark
    && text.slice(end, end + mark.length) === mark
    && text[openAt - 1] !== mark
    && text[end + mark.length] !== mark;
  if (already) {
    return {
      text: text.slice(0, openAt) + inner + text.slice(end + mark.length),
      from: openAt,
      to: end + mark.length,
      start: openAt,
      end: openAt + inner.length,
    };
  }
  return {
    text: text.slice(0, start) + mark + inner + mark + text.slice(end),
    from: start,
    to: end,
    start: start + mark.length,
    end: end + mark.length,
  };
}
