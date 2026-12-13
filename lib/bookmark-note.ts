/** The body a bookmark note keeps: its link, and then the page.
 *
 *  A bookmark is a note in the Bookmarks folder (lib/favourites.ts), and everything that recognises one
 *  reads the link out of its body with `firstLink` (lib/bookmark-url.ts): the row in both lists, the
 *  duplicate check, the favourites pane. So the link stays the first line of the body, exactly where it was
 *  when a bookmark was nothing but its link, and the page's text follows it after a blank line. Nothing
 *  else about a bookmark moves: `isBookmark` is still the folder, the row still reads the link back out of
 *  the same place, and a note written before this change - body: the link alone - is still a bookmark with
 *  no migration to run and nothing to go back and fix.
 *
 *  The text is the reader's markdown with the parts this app will not draw taken out (a remote picture is
 *  never loaded: lib/markdown.ts refuses every image that is not a file on the device, and the CSP has no
 *  host for one), and it is capped, because a note is a note and a page can be a book.
 */
import { norm } from "./links";
import type { PageRead } from "./page-read";

/** How much of a page a note keeps. Above this the reader starts drawing a note in pieces and defers the
 *  blocks it is not looking at (LARGE_NOTE_CHARS, 200,000), and the writing surface holds the whole note at
 *  once: 60,000 characters is a long article, is drawn in one pass, and types without a pause on a phone.
 *  A page longer than this keeps its beginning and says where the rest is. */
export const BOOKMARK_CONTENT_LIMIT = 60_000;

/** What a bookmark says when the page could not be read. It is the note's own line, not a toast: the person
 *  opens the note a week later and still has to be able to tell a page that was never saved from a page
 *  that was saved empty. */
export const BOOKMARK_UNREAD = "> This page could not be read. Open the link to read it.";

/** What a clip says when it could not keep every picture: one line, before the page, naming the number and
 *  the way to see them. A note that quietly lost half its pictures reads as a page that had none. */
export const picturesUnsaved = (count: number) =>
  `> ${count} picture${count === 1 ? "" : "s"} on this page could not be saved for reading offline. Open the link to see ${count === 1 ? "it" : "them"}.`;

/** What a page that is longer than a note holds ends with. */
export const BOOKMARK_TRUNCATED = "> The page was longer than a note holds, so this is the beginning of it. Open the link to read the rest.";

/** A numbered reference marker from a page that cites its sources: `[[1]](https://…#cite_note-1)`. The
 *  bracket inside a bracket is what the renderer's inline parser cannot read, and the whole marker came out
 *  as a raw URL in the middle of the sentence. The number stays as plain text, which is what the page shows. */
const CITATION = /\[\[([^\]\n]{1,20})\]\]\((?:[^()\s]|\([^()]*\))*\)/g;
/** A picture, alone or wrapped in a link (a thumbnail in an article usually is). The link goes first, so
 *  removing a picture does not leave an empty `[](…)` behind. */
const LINKED_IMAGE = /\[!\[[^\]]*\]\([^)]*\)\]\([^)]*\)/g;
/** A picture whose bytes are not on the device. A picture the clip kept is `![alt](attach:<id>)`, which the
 *  renderer draws from the local store, so it must survive this pass: the `(?!attach:)` is the difference
 *  between a clipped page with its photographs and one with none. */
const IMAGE = /!\[[^\]]*\]\((?!attach:)[^)]*\)/g;
/** A line that held nothing but a link around a picture. */
const PICTURE_LINE = /^[ \t]*\[\]\([^)]*\)[ \t]*$/gm;

/** How many fences a piece of text opens. An odd count means the text ends inside a code block. */
const fences = (text: string) => (text.match(/^```/gm) ?? []).length;

/** The text cut to the note's size, at a paragraph break, and closed: a fence the cut left open would
 *  swallow the line that says where the rest is. */
function capText(text: string): string {
  if (text.length <= BOOKMARK_CONTENT_LIMIT) return text;
  let cut = text.lastIndexOf("\n\n", BOOKMARK_CONTENT_LIMIT);
  if (cut < BOOKMARK_CONTENT_LIMIT / 2) cut = text.lastIndexOf("\n", BOOKMARK_CONTENT_LIMIT);
  if (cut < 0) cut = BOOKMARK_CONTENT_LIMIT;
  // A pair of surrogates split down the middle is two replacement characters: an emoji at the boundary is
  // moved back rather than broken.
  const before = text.charCodeAt(cut - 1);
  if (before >= 0xd800 && before <= 0xdbff) cut -= 1;
  let kept = text.slice(0, cut).trimEnd();
  if (fences(kept) % 2 === 1) {
    const open = kept.lastIndexOf("\n```");
    if (open > 0) kept = kept.slice(0, open).trimEnd();
  }
  return `${kept}\n\n${BOOKMARK_TRUNCATED}`;
}

/** The page's text as the note keeps it: the reader's markdown, with the pictures it will not draw taken
 *  out, and without a second copy of the note's own name at the top. */
export function pageText(raw: string, title?: string | null): string {
  let text = raw.replace(/\r\n?/g, "\n");
  text = text.replace(CITATION, "[$1]");
  text = text.replace(LINKED_IMAGE, "").replace(IMAGE, "").replace(PICTURE_LINE, "");
  // The note's header already says its name, and a page's first heading is usually the same words: two
  // large copies of one name is the note looking like two notes (the rule lib/notes.ts applies to a note's
  // own title heading). A first heading that names something else is the page's text and stays.
  const first = /^\uFEFF?#[ \t]+(.+?)[ \t]*(?:\n|$)/.exec(text);
  if (first && title && norm(first[1]) === norm(title)) text = text.slice(first[0].length);
  // Three blank lines in a row is a gap in the source, not a shape a note needs.
  text = text.replace(/\n{3,}/g, "\n\n").trim();
  return capText(text);
}

/** The body a bookmark keeps for a link and the page read from it, or for a page that could not be read.
 *  Either way the link is the first line, so the note is a bookmark before and after the page arrives. */
export function bookmarkBody(url: string, page: PageRead | null, extra: { unsavedPictures?: number } = {}): string {
  const text = page?.content ? pageText(page.content, page.title) : "";
  if (!text) return `${url}\n\n${BOOKMARK_UNREAD}`;
  // The line about pictures goes above the page: a person opening the note should learn what is missing
  // before they read, not after they scroll past the gap.
  const unsaved = extra.unsavedPictures && extra.unsavedPictures > 0 ? `${picturesUnsaved(extra.unsavedPictures)}\n\n` : "";
  return `${url}\n\n${unsaved}${text}`;
}
