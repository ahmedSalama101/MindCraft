import { maskNonProse, norm, scanLinks } from "./links";
import { findByTitle, type Note } from "./notes";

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
  for (const link of scanLinks(note.content)) {
    const key = norm(link.target);
    if (!key || seen.has(key)) continue;
    seen.add(key);
    out.push({ title: link.target, note: findByTitle(notes as Note[], link.target) ?? null });
  }
  return out;
}

/** Notes that name this note in their text without linking to it.
 *
 *  Read through the non-prose mask - fences, comments, indented code and inline code spans all blanked - and
 *  with the link spans blanked too, so a mention inside code or inside a `[[link]]` is not counted twice: a
 *  note that already links here is a backlink, not a mention. The match
 *  is on the whole title, case-insensitively, and only for titles long enough to mean something: a note
 *  called "a" would otherwise be mentioned by half the notebook.
 */
export function unlinkedMentions(notes: readonly Note[], note: Note, limit = 20): Note[] {
  const title = norm(note.title);
  if (title.length < 2) return [];
  const out: Note[] = [];
  for (const other of notes) {
    if (other.id === note.id) continue;
    const { masked } = maskNonProse(other.content, { blankCodeSpans: true });
    const chars = masked.split("");
    for (const link of scanLinks(other.content)) {
      for (let i = link.start; i < link.end && i < chars.length; i++) chars[i] = " ";
    }
    if (mentions(chars.join(""), title)) out.push(other);
  }
  return out.sort((a, b) => a.title.localeCompare(b.title)).slice(0, limit);
}

/** Whether `text` says `title` as words, not as part of a longer word: "Reading list" is mentioned by
 *  "see the reading list", and not by "reading lists". */
function mentions(text: string, title: string): boolean {
  const escaped = title.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const before = /^[a-z0-9]/i.test(title) ? "(?<![a-z0-9])" : "";
  const after = /[a-z0-9]$/i.test(title) ? "(?![a-z0-9])" : "";
  return new RegExp(`${before}${escaped}${after}`, "i").test(text);
}
