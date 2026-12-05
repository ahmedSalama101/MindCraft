import { Note, norm } from "./notes";
import { tagsIn } from "./tags";

export type Query = { words: string[]; exact: string[]; tags: string[]; paths: string[] };

/** Search syntax: `tag:work`, `path:Work/Ideas`, `"exact phrase"`, plus plain words.
 *  Plain words and exact phrases must all be present; tags and paths narrow the set. */
export function parseQuery(q: string): Query {
  const words: string[] = [], exact: string[] = [], tags: string[] = [], paths: string[] = [];
  const re = /"([^"]*)"|(\S+)/g;
  for (const m of q.matchAll(re)) {
    if (m[1] !== undefined) {
      const v = m[1].trim();
      if (v) exact.push(v.toLowerCase());
      continue;
    }
    const tok = m[2];
    const kv = /^([a-z]+):(.*)$/i.exec(tok);
    if (kv && /^(tag|path)$/i.test(kv[1]) && kv[2]) {
      const v = kv[2].replace(/^#/, "").replace(/^["']|["']$/g, "").trim().toLowerCase();
      // One entry per tag or path, however many times it is written. `tag:work tag:work` is the same
      // filter twice, and a list that says "work" twice makes the search box look like it is doing more
      // than it is (query corpus: tag-operator-deduped).
      if (v && !(kv[1].toLowerCase() === "tag" ? tags : paths).includes(v)) {
        (kv[1].toLowerCase() === "tag" ? tags : paths).push(v);
      }
    } else if (tok.trim()) words.push(tok.toLowerCase());
  }
  return { words, exact, tags, paths };
}

export function runSearch(notes: Note[], q: string): Note[] {
  const p = parseQuery(q);
  if (!p.words.length && !p.exact.length && !p.tags.length && !p.paths.length) return [];
  return notes.filter((n) => {
    const title = norm(n.title), body = n.content.toLowerCase(), folder = n.folder.toLowerCase();
    if (p.tags.length && !p.tags.every((t) => tagsIn(n.content).includes(t))) return false;
    if (p.paths.length && !p.paths.every((f) => folder === f || folder.startsWith(f + "/"))) return false;
    for (const w of p.words) if (!title.includes(w) && !body.includes(w) && !folder.includes(w)) return false;
    for (const e of p.exact) if (!title.includes(e) && !body.includes(e)) return false;
    return true;
  });
}

/** Text used for the result snippet: the first plain word or phrase of the query. */
export const snippetTerm = (q: string) => {
  const p = parseQuery(q);
  return p.exact[0] || p.words[0] || "";
};
