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

/** The words a piece of text is made of, so a query word is compared to whole words instead of to any
 *  run of characters inside them. Splitting on everything that is not a letter or a digit keeps Arabic,
 *  accents and `#tag` usable without a table of separators. */
const wordTokens = (text: string) => text.split(/[^\p{L}\p{N}]+/u).filter(Boolean);

/** The one English rule the client carries: a trailing plural `s` does not make a different word.
 *
 *  This is not a stemmer and does not pretend to be one. It is here because the query corpus pins one
 *  plural case (`plural-query-matches-singular`: "meetings" must find "meeting"), and because the two
 *  rules that matter for that case are "strip one trailing s" and "leave `ss` alone", which is a rule a
 *  reader can check. A real stemmer lives in the API, which is the engine the corpus was measured on;
 *  `stem-query-matches` ("meet" finds "meeting") still fails here, and the test file says so. */
const pluralStem = (word: string) => (word.length > 3 && word.endsWith("s") && !word.endsWith("ss") ? word.slice(0, -1) : word);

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
    const bodyWords = wordTokens(body);
    const titleWords = wordTokens(title);
    const folderWords = wordTokens(folder);
    for (const w of p.words) {
      // The query word is split the same way the text is, so "follow-up" is "follow" and "up", "2026-12-05"
      // is three numbers and "v1.2" is "v1" and "2". Every piece has to be there: that is what a person
      // means when they type a date or a version, and it is what keeps a bare word with punctuation in it
      // from matching nothing at all. A word with no letters or digits in it keeps the old substring test.
      const pieces = wordTokens(w);
      if (!pieces.length) {
        if (!title.includes(w) && !body.includes(w) && !folder.includes(w)) return false;
        continue;
      }
      // A piece matches the same word, or the same word with the plural s on either side. It does not match
      // a longer word that happens to start with it: that is `stem-not-substring`, the case where a note
      // titled "Notebook" came back for the query "note".
      for (const piece of pieces) {
        const stem = pluralStem(piece);
        const hit = [titleWords, folderWords, bodyWords].some((words) => words.some((t) => pluralStem(t) === stem));
        if (!hit) return false;
      }
    }
    for (const e of p.exact) if (!title.includes(e) && !body.includes(e)) return false;
    return true;
  });
}

/** Text used for the result snippet: the first plain word or phrase of the query. */
export const snippetTerm = (q: string) => {
  const p = parseQuery(q);
  return p.exact[0] || p.words[0] || "";
};
