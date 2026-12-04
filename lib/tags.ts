import { Note } from "./notes";

/** Tags are written inline in a note: #work, #ideas/read, #مشاريع. Code is ignored so a # in a
 *  code block is never a tag. */
const TAG_RE = /(?:^|[\s(（[{])#([\p{L}\p{N}_/-]{1,60})/gu;

const stripCode = (s: string) => s.replace(/```[\s\S]*?```/g, " ").replace(/`[^`\n]*`/g, " ");

export function tagsIn(content: string): string[] {
  const out = new Set<string>();
  for (const m of stripCode(content).matchAll(TAG_RE)) {
    const t = m[1].replace(/[.,;:!?]+$/, "").toLowerCase();
    if (t) out.add(t);
  }
  return [...out];
}

export function noteTags(n: Note): string[] {
  return tagsIn(n.content);
}

export function tagCounts(notes: Note[]): { tag: string; count: number }[] {
  const c = new Map<string, number>();
  for (const n of notes) for (const t of tagsIn(n.content)) c.set(t, (c.get(t) ?? 0) + 1);
  return [...c.entries()].map(([tag, count]) => ({ tag, count })).sort((a, b) => b.count - a.count || a.tag.localeCompare(b.tag));
}

export const hasTag = (n: Note, tag: string) => tagsIn(n.content).includes(tag.trim().toLowerCase().replace(/^#/, ""));
