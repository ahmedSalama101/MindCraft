/** Comparing names the way a person reads them.
 *
 *  Plain string comparison puts `tag10` before `tag2`, which is how a notebook with numbered tags came to
 *  look shuffled in the tag row. Numbers inside a name are compared as numbers, case is ignored for the
 *  ordering (so `Work` and `work` are one group, not two), and the collator's own rules put Arabic and Latin
 *  letters in an order a reader recognises rather than one code points produce.
 *
 *  The collator is created once: constructing one is the expensive part, and tag lists are sorted on every
 *  keystroke of a filter.
 */
const collator = new Intl.Collator(undefined, { numeric: true, sensitivity: "base" });

/** A total order: the collator decides, and two names it calls equal fall back to a plain comparison so the
 *  same list cannot reorder itself between two renders. */
export function naturalCompare(a: string, b: string): number {
  const byCollator = collator.compare(a, b);
  if (byCollator !== 0) return byCollator;
  return a < b ? -1 : a > b ? 1 : 0;
}
