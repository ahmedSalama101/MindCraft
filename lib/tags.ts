import { Note } from "./notes";
import { maskNonProse } from "./links";
import { parseFrontmatter } from "./frontmatter";
import { naturalCompare } from "./natural";

/** Tags are written inline in a note: #work, #ideas/read, #مشاريع. Code is ignored so a # in a code
 *  block, a code span or an HTML comment is never a tag.
 *
 *  What counts as "not prose" is decided in one place, lib/links.ts: this module used to carry its own
 *  two regexes, so a tilde fence, an indented block and an HTML comment all leaked tags out of code. */
const TAG_RE = /(?:^|[\s(（[{])#([\p{L}\p{N}_/-]+)/gu;

/** A name longer than this is plain text, not a tag. It is not truncated to fit: half a word is not
 *  what the person wrote. */
export const MAX_TAG_LENGTH = 60;

/** Tags in a note. `explicit` is the tag list a note carries as data (a synced record, or a file that
 *  names its tags); it is merged additively with the tags written in the text, and the same rules apply to
 *  both, so one input cannot smuggle in a tag the other would reject. */
export function tagsIn(content: string, explicit: readonly string[] = []): string[] {
  const out = new Set<string>();
  const keep = (raw: string) => {
    const t = raw.replace(/[.,;:!?]+$/, "").replace(/^#/, "").toLowerCase();
    if (!t || t.length > MAX_TAG_LENGTH) return;
    if (!/^[\p{L}\p{N}_/-]+$/u.test(t)) return;
    out.add(t);
  };
  const { masked } = maskNonProse(content, { blankCodeSpans: true });
  for (const m of masked.matchAll(TAG_RE)) keep(m[1]);
  for (const t of explicit) keep(String(t).trim());
  return [...out];
}

/** The tags a note carries as data rather than as text: its `tags` (or `tag`) property in its own
 *  frontmatter. This is where the properties panel writes them and where Obsidian keeps them, so a note
 *  tagged that way is tagged - before this, a note tagged through the panel counted as having no tags at
 *  all, and neither the row nor the filter saw it. */
export function frontmatterTags(content: string): string[] {
  const front = parseFrontmatter(content);
  if (!front) return [];
  const out: string[] = [];
  for (const p of front.properties) {
    const key = p.key.trim().toLowerCase();
    if (key === "tags" || key === "tag") out.push(...p.values);
  }
  return out;
}

export function noteTags(n: Note): string[] {
  return tagsIn(n.content, frontmatterTags(n.content));
}

/** A note's tags, remembered for that note object.
 *
 *  Every tag surface asks this of every note: the tag counts, the row labels, the filter. `tagsIn` runs a
 *  regular expression over the whole body, so on a four-hundred-note notebook the tag work was 43ms of a
 *  single blocking task, paid again on every keystroke and every open, because the note list is rebuilt each
 *  time and the memo runs over all of it. Notes are replaced rather than mutated, so the object is a sound
 *  key: a note that changes is a new object and is read again, and one that did not is answered from here. */
const tagCache = new WeakMap<Note, string[]>();
export function noteTagsCached(n: Note): string[] {
  const hit = tagCache.get(n);
  if (hit) return hit;
  const tags = noteTags(n);
  tagCache.set(n, tags);
  return tags;
}

export function tagCounts(notes: Note[]): { tag: string; count: number }[] {
  const c = new Map<string, number>();
  for (const n of notes) for (const t of noteTagsCached(n)) c.set(t, (c.get(t) ?? 0) + 1);
  // Most-used first, and names compared the way a person reads them: `tag2` before `tag10`, and the same
  // order the tag-filtered list uses, so the row and the list cannot disagree.
  return [...c.entries()].map(([tag, count]) => ({ tag, count })).sort((a, b) => b.count - a.count || naturalCompare(a.tag, b.tag));
}

export const hasTag = (n: Note, tag: string) => noteTagsCached(n).includes(tag.trim().toLowerCase().replace(/^#/, ""));
