/** Tags suggested by the model, and the one way they may reach a note.
 *
 *  A suggestion is not an edit. The model replies with candidate names, this file keeps only the ones that
 *  are tags by the app's own rule, and nothing is written until the person picks a name and the write goes
 *  through the note's unchanged-since-it-was-read check. The names are appended as one `#a #b` line, which is
 *  how the app already reads a tag: no property block is rewritten, no existing text moves, and undo takes
 *  the whole line back in one step.
 */
import { indexableText } from "./index-text";
import type { Note } from "./notes";
import { noteTags, tagsIn } from "./tags";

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

/** The note with the chosen names appended as one tag line.
 *
 *  A name the note already carries is not written again, so tapping the same suggestion twice, or accepting
 *  a name that arrived in another tab in the meantime, adds nothing. The line goes after a blank line at the
 *  end of the note, which is where a person would write it and where the tag scanner reads it. */
export function withTags(content: string, tags: readonly string[]): string {
  const have = new Set(tagsIn(content));
  const fresh = tags.filter((tag) => !have.has(tag));
  if (!fresh.length) return content;
  const line = tagsLine(fresh);
  const base = content.replace(/\s+$/, "");
  return base ? `${base}\n\n${line}\n` : `${line}\n`;
}
