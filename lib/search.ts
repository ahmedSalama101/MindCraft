import { Note, norm } from "./notes";
import { tagsIn } from "./tags";

export type Query = { words: string[]; exact: string[]; tags: string[]; paths: string[] };

/** Search syntax: `tag:work`, `path:Work/Ideas`, `"exact phrase"`, plus plain words.
 *  Plain words and exact phrases must all be present; tags and paths narrow the set. A tag is lowercased
 *  because it is a name compared without case; a path keeps the case it was written in, and the filter is
 *  what ignores case. */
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
      const isTag = kv[1].toLowerCase() === "tag";
      const raw = kv[2].replace(/^["']|["']$/g, "").trim();
      const value = isTag ? raw.replace(/^#/, "").toLowerCase() : raw;
      // One entry per tag or path, however many times it is written. `tag:work tag:work` is the same
      // filter twice, and a list that says "work" twice makes the search box look like it is doing more
      // than it is (query corpus: tag-operator-deduped).
      const list = isTag ? tags : paths;
      const seen = isTag ? list.includes(value) : list.some((p) => p.toLowerCase() === value.toLowerCase());
      if (value && !seen) list.push(value);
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
    // The query keeps a path's case so a person sees what they typed; the comparison is the part that
    // does not care about case, because a folder in the tree and a name typed into a search box are the
    // same name.
    if (p.paths.length && !p.paths.every((f) => {
      const path = f.toLowerCase();
      return folder === path || folder.startsWith(path + "/");
    })) return false;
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
