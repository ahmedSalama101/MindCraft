/** Whether the pointer movement between two points was a tap.
 *
 *  A tap has to be told from the drag that scrolls a note: `pointerup` arrives at the end of both, and a drag
 *  that happens to finish over a paragraph must not open that paragraph for editing. The slop is generous on
 *  purpose, because a finger that taps still moves a little on the way down and up.
 */
export function isTap(start: { x: number; y: number }, end: { x: number; y: number }, slop = 10): boolean {
  return Math.hypot(end.x - start.x, end.y - start.y) <= slop;
}
