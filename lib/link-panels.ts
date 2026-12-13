import { maskNonProse, norm } from "./links";
import { preparedLibrary, preparedNote } from "./link-cache";
import { findByTitle, type Note } from "./notes";
import { cachedRegExp } from "./regex-cache";

/** One link the note makes, and the note it lands on if there is one. A target with no note is not an
 *  error: it is a note the person has not written yet, and the panel says so instead of hiding it. */
export type OutboundLink = { title: string; note: Note | null };

/** Where this note points, in the order the links appear, once each.
 *
 *  The backlinks panel answers "who points at me". This is the other half, and without it a note's own links
 *  are only visible by reading the body: a note that links to six others looked like it linked to none.
 */
export function outboundLinks(notes: readonly Note[], note: Note): OutboundLink[] {
  const seen = new Set<string>();
  const out: OutboundLink[] = [];
  for (const link of preparedNote(note).links) {
    if (!link.key || seen.has(link.key)) continue;
    seen.add(link.key);
    out.push({ title: link.raw, note: findByTitle(notes as Note[], link.raw) ?? null });
  }
  return out;
}

/** Notes that name this note in their text without linking to it.
 *
 *  Read through the non-prose mask - fences, comments, indented code and inline code spans all blanked - and
 *  with the link spans blanked too, so text that only looks like a mention is not counted: not inside code,
 *  and not inside a `[[link]]`. Blanking the link spans also means a note whose `[[Reading list]]` already
 *  lands here is not listed a second time as a mention. That is the usual case, but it is not the rule: a
 *  link to a different title, or a link that resolves nowhere, leaves its text out of the count as well,
 *  because it is a link and this panel is about plain text.
 *
 *  The match is on the whole title, case-insensitively, and any run of whitespace in the title matches any
 *  run of whitespace in the note, so a title broken across a line ("Reading" then "list") still counts. It is
 *  only for titles long enough to mean something: a note called "a" would otherwise be mentioned by half the
 *  notebook.
 */
export function unlinkedMentions(notes: readonly Note[], note: Note, limit = 20): Note[] {
  const title = norm(note.title);
  if (title.length < 2) return [];
  const pattern = mentionPattern(title);
  const prepared = preparedLibrary(notes);
  const out: Note[] = [];
  for (let i = 0; i < notes.length; i++) {
    const other = notes[i];
    if (other.id === note.id) continue;
    // A note too large to keep its masked text falls back to masking it here, once.
    const text = prepared[i].mentions ?? maskedText(other);
    if (pattern.test(text)) out.push(other);
  }
  return out.sort((a, b) => a.title.localeCompare(b.title)).slice(0, limit);
}

/** The masked text of one note, for the notes the cache refuses to hold. */
function maskedText(note: Note): string {
  return maskNonProse(note.content, { blankCodeSpans: true }).masked;
}

/** Whether `text` says `title` as words, not as part of a longer word: "Reading list" is mentioned by
 *  "see the reading list", and not by "reading lists". */
function mentions(text: string, title: string): boolean {
  return mentionPattern(title).test(text);
}

/** The same rule as a pattern, built once per call instead of once per note. */
function mentionPattern(title: string): RegExp {
  const escaped = title.replace(/[.*+?^${}()|[\]\\]/g, "\\$&").replace(/\s+/g, "\\s+");
  const before = /^[a-z0-9]/i.test(title) ? "(?<![a-z0-9])" : "";
  const after = /[a-z0-9]$/i.test(title) ? "(?![a-z0-9])" : "";
  // Built from a note's title, which changes rarely and is asked for on every keystroke.
  return cachedRegExp(`${before}${escaped}${after}`, "i");
}
