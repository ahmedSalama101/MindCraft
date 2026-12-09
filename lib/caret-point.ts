/** The caret position under a point on the screen, whichever API this browser answers with.
 *
 *  Blink and WebKit answer `caretRangeFromPoint`, which reports a Range. Firefox has never had it: it answers
 *  `caretPositionFromPoint`, which reports the node and the offset in it instead. Only one of the two exists
 *  in a given browser, so asking for the one that is missing is not a failure the caller can recover from.
 *
 *  That is what made every tap in Firefox put the caret at the start of the block: the editor asked for a
 *  Range, got nothing, and fell back to the block's own start. A note is one block, so the caret landed at
 *  the top of the note and everything typed went there.
 */
export type CaretPoint = { node: Node; offset: number };

/** A document that may answer either API. Neither is in the DOM lib's `Document`, and a browser only has one. */
type PointDoc = {
  caretRangeFromPoint?: (x: number, y: number) => Range | null;
  caretPositionFromPoint?: (x: number, y: number) => { offsetNode: Node; offset: number } | null;
};

export function caretPointFrom(doc: PointDoc, x: number, y: number): CaretPoint | null {
  const range = doc.caretRangeFromPoint?.(x, y);
  if (range) return { node: range.startContainer, offset: range.startOffset };
  const position = doc.caretPositionFromPoint?.(x, y);
  if (position) return { node: position.offsetNode, offset: position.offset };
  return null;
}
