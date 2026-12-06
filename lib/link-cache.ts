import { maskNonProse, norm, scanLinks } from "./links";
import type { Note } from "./notes";

/** What the three link panels need to know about one note, worked out once per version of that note.
 *
 *  The panels used to redo this for every note on every render of the editor: `backlinks` ran a link scan
 *  over the whole library, and `unlinkedMentions` masked the code blocks, split the text into characters
 *  and re-joined it, per note. On a 500-note library of 5,000-character notes that was 410 ms per render,
 *  and it ran again on every keystroke because the editor re-renders on each one.
 *
 *  A note's `updated` stamp is written by every path that changes it (edit, rename, delete, restore,
 *  revision restore), so it is the version of that note, and this cache is keyed on it. A keystroke
 *  re-prepares one note, not the library. */

/** Notes above this size are not kept in the cache as text: the masked copy would double the memory a
 *  pathological note already takes, and a mention panel over a 200k-character note is not worth that. */
const CACHE_TEXT_LIMIT = 100_000;

type Prepared = {
  /** The exact text this was prepared from. Comparing it is the invalidation test: a note whose text
   *  changed is re-prepared even when a caller left its `updated` stamp alone. The comparison is a
   *  pointer check first, so an untouched note costs nothing. */
  content: string;
  updated: number;
  deletedAt: number | undefined;
  /** Each link in the note, in order: the target as written, and its normalised key. */
  links: { raw: string; key: string }[];
  /** The note's text with code spans and link spans blanked, or null when the note is too big to keep. */
  mentions: string | null;
};

const cache = new Map<string, Prepared>();

function prepare(note: Note): Prepared {
  const found = scanLinks(note.content);
  const links = found.map((l) => ({ raw: l.target, key: norm(l.target) }));
  let mentions: string | null = null;
  if (note.content.length <= CACHE_TEXT_LIMIT) {
    const { masked } = maskNonProse(note.content, { blankCodeSpans: true });
    const chars = masked.split("");
    for (const link of found) {
      for (let i = link.start; i < link.end && i < chars.length; i++) chars[i] = " ";
    }
    mentions = chars.join("");
  }
  return { content: note.content, updated: note.updated, deletedAt: note.deletedAt, links, mentions };
}

/** The prepared form of one note, re-prepared only when that note has changed. */
export function preparedNote(note: Note): Prepared {
  const hit = cache.get(note.id);
  if (hit && hit.content === note.content && hit.updated === note.updated && hit.deletedAt === note.deletedAt) {
    return hit;
  }
  const next = prepare(note);
  cache.set(note.id, next);
  return next;
}

/** Prepares every note and forgets the ones that are no longer in the library, so a deleted note does not
 *  keep its text in memory for the rest of the session. */
export function preparedLibrary(notes: readonly Note[]): Prepared[] {
  const out = notes.map(preparedNote);
  if (cache.size > notes.length) {
    const live = new Set(notes.map((n) => n.id));
    for (const id of cache.keys()) if (!live.has(id)) cache.delete(id);
  }
  return out;
}

/** Test seam: the cache is process-wide on purpose (it describes notes, not a render). */
export function resetLinkCache(): void {
  cache.clear();
}
