/** `%%hidden%%`: text a person keeps in a note without showing it. It is drawn as nothing and it is not
 *  searchable, because a search result that quotes a comment shows what the note deliberately hides.
 *
 *  Both of those need the same trick: the comment is replaced by spaces, one for one, so the result is
 *  the same length as the note. Rendering can then parse the blanked text and every offset in it is the
 *  offset of the same character in the note, which is what lets search find a match and still cut the
 *  snippet from the right place.
 *
 *  What is *not* a comment is decided in one place, lib/links.ts: `%%` inside a fenced block, an
 *  indented block or a code span is code, and a note that shows code containing `%%` must keep showing it.
 */
import { maskNonProse } from "./links";

/** One comment, closed. Non-greedy, and it may span lines, which is how a block comment is written. */
const COMMENT = /%%[\s\S]*?%%/g;

/** The note with every comment replaced by spaces, at the same length. A comment that is never closed
 *  stays visible: half a marker is not a reason to hide the rest of the note. */
export function maskComments(src: string): string {
  if (!src.includes("%%")) return src;
  const { masked, codeSpans } = maskNonProse(src);
  const chars = src.split("");
  for (const m of src.matchAll(COMMENT)) {
    const start = m.index!;
    const end = start + m[0].length;
    // Inside a fence or an HTML comment the mask already has a space where the marker sits.
    if (masked[start] === " ") continue;
    // Inside a code span the marker is code too.
    if (codeSpans.some(([s, e]) => start >= s && start < e)) continue;
    for (let i = start; i < end; i++) if (chars[i] !== "\n") chars[i] = " ";
  }
  return chars.join("");
}

/** The comment text a note holds, in order, without the markers. Used by tests and by nothing else: the
 *  reader is not meant to see it. */
export function commentsIn(src: string): string[] {
  const masked = maskComments(src);
  const out: string[] = [];
  for (const m of src.matchAll(COMMENT)) {
    if (masked[m.index!] !== " ") continue;
    const text = src.slice(m.index! + 2, m.index! + m[0].length - 2).trim();
    if (text) out.push(text);
  }
  return out;
}
