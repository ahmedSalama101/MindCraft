/** Tags suggested by the model, and the one way they may reach a note.
 *
 *  A suggestion is not an edit. The model replies with candidate names, this file keeps only the ones that
 *  are tags by the app's own rule, and nothing is written until the person picks a name and the write goes
 *  through the note's unchanged-since-it-was-read check. The names go into the note's own `tags` property,
 *  the one the properties block, the panel and the tag scanner all already read, so a note has one tag list
 *  and one place to look at it. An existing list is merged into, never replaced, and the note's text is not
 *  touched.
 */
import { indexableText } from "./index-text";
import type { Note } from "./notes";
import { parseFrontmatter } from "./frontmatter";
import { setField } from "./properties";
import { frontmatterTags, noteTags, tagsIn } from "./tags";

export const TAG_SUGGEST_LIMITS = {
  /** The most note text one request carries. */
  maxContentChars: 2000,
  /** The most names one reply may contribute, however many it lists. */
  maxTags: 5,
  /** The most note title one request carries. */
  maxTitleChars: 160,
} as const;

export const TAG_SYSTEM = `You suggest tags for one note the user wrote. A tag is a short name the person would use to find this note again.
- Reply with one tag per line and nothing else: no bullets, no numbers, no explanation, no "#".
- A tag is one word in the note's own language: letters (any script), digits, "_", "-", and "/" for a hierarchy such as ideas/read. Lowercase. At most 60 characters.
- Suggest 1 to 5 tags for the note's subject, not for its form: "work" or "مشاريع", never "note" or "text".
- Never suggest a tag the note already has.
- If the note has no clear subject, reply exactly: NONE`;

/** The one message one suggestion request carries: the title, the tags already there (so the model is not
 *  guessing which names are taken), and the note's visible text.
 *
 *  The body is `indexableText`, the same text search reads: frontmatter is the note's properties, not its
 *  subject, and a `%%comment%%` is text the note hides from the reader. Both are masked here rather than
 *  sent, so a private comment cannot become a public tag. */
export function tagRequest(note: Note, existing: readonly string[] = noteTags(note)): string {
  const title = note.title.replace(/\s+/g, " ").trim().slice(0, TAG_SUGGEST_LIMITS.maxTitleChars);
  const body = indexableText(note.content).trim().slice(0, TAG_SUGGEST_LIMITS.maxContentChars);
  const have = existing.length ? existing.map((tag) => `#${tag}`).join(" ") : "none";
  return `Title: ${title}\nAlready tagged: ${have}\n\n<note>\n${body}\n</note>`;
}

/** The names a reply actually proposes.
 *
 *  A candidate is read back through `tagsIn`, the scanner that decides what a tag is everywhere else in the
 *  app, so there is no second rule to drift: a name with a space, a full stop, an over-long name or anything
 *  else the note's own reader would not see as a tag is dropped here for exactly that reason. Names the note
 *  already has are dropped too, and so are repeats within one reply. */
export function parseTagSuggestions(reply: string, existing: readonly string[] = []): string[] {
  if (/^none\b/i.test(reply.trim())) return [];
  const have = new Set(existing.map((tag) => tag.toLowerCase()));
  const out: string[] = [];
  for (const raw of reply.split(/\r?\n/)) {
    const line = raw
      .trim()
      .replace(/^(?:[-*•]|\d+[.)])\s*/, "")
      .replace(/[`"'#]/g, "")
      .trim()
      .toLowerCase();
    if (!line) continue;
    const read = tagsIn(`#${line}`);
    if (read.length !== 1 || read[0] !== line) continue;
    if (have.has(line) || out.includes(line)) continue;
    out.push(line);
    if (out.length >= TAG_SUGGEST_LIMITS.maxTags) break;
  }
  return out;
}

/** The line a set of names is written as. */
export const tagsLine = (tags: readonly string[]) => tags.map((tag) => `#${tag}`).join(" ");

/** The note with the chosen names in its own `tags` property.
 *
 *  Merged into whatever the property already holds rather than replacing it, so a note he tagged by hand keeps
 *  its tags and gains the new ones. A name the note already carries - in the property, or written inline in
 *  its text, which the same scanner reads - is not written again, so accepting a name that arrived in another
 *  tab meanwhile adds nothing. The note's text is never touched: no line is appended, nothing moves, and a
 *  note with no frontmatter gets one at the top, which is the only place the property is read from. */
export function withTags(content: string, tags: readonly string[]): string {
  const have = new Set(tagsIn(content, frontmatterTags(content)));
  const fresh = tags.map((tag) => tag.trim().toLowerCase()).filter((tag) => tag && !have.has(tag));
  if (!fresh.length) return content;
  // A note that already names the property `tag` keeps that spelling instead of growing a second list.
  const key = parseFrontmatter(content)?.properties.find((p) => ["tags", "tag"].includes(p.key.trim().toLowerCase()))?.key ?? "tags";
  const existing = frontmatterTags(content);
  const written = new Set(existing.map((tag) => tag.toLowerCase()));
  return setField(content, { key, type: "tags", values: [...existing, ...fresh.filter((tag) => !written.has(tag))] });
}
