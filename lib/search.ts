import { Note, norm } from "./notes";
import { tagsIn } from "./tags";
import { indexableText } from "./index-text";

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
    } else if (kv && /^(tag|path)$/i.test(kv[1])) {
      // "tag:" with nothing after it is a half-typed operator, not a word to search for. Searching for the
      // literal "tag:" narrowed the result to notes containing it and returned nothing, which is what a
      // person sees when they type the operator before the value.
      continue;
    } else if (tok.trim()) words.push(tok.toLowerCase());
  }
  return { words, exact, tags, paths };
}

/** Whether `word` appears in `text` as a whole word: an occurrence with no letter or digit on either side.
 *  indexOf-driven, so it allocates nothing, and it is only used for the plural fold. */
const hasWord = (text: string, word: string) => {
  const edge = (c: string | undefined) => !!c && /[\p{L}\p{N}]/u.test(c);
  for (let i = text.indexOf(word); i !== -1; i = text.indexOf(word, i + 1)) {
    if (!edge(text[i - 1]) && !edge(text[i + word.length])) return true;
  }
  return false;
};

/** The one English rule the client carries: a trailing plural `s` does not make a different word.
 *
 *  This is not a stemmer and does not pretend to be one. It is here because the query corpus pins one
 *  plural case (`plural-query-matches-singular`: "meetings" must find "meeting"), and because the two
 *  rules that matter for that case are "strip one trailing s" and "leave `ss` alone", which is a rule a
 *  reader can check. A real stemmer lives in the API, which is the engine the corpus was measured on;
 *  `stem-query-matches` ("meet" finds "meeting") needs no stemmer now that a bare term matches a substring. */
const pluralStem = (word: string) => (word.length > 3 && word.endsWith("s") && !word.endsWith("ss") ? word.slice(0, -1) : word);

export function runSearch(notes: Note[], q: string): Note[] {
  const p = parseQuery(q);
  if (!p.words.length && !p.exact.length && !p.tags.length && !p.paths.length) return [];
  return notes.filter((n) => {
    // The body is the note without its frontmatter block and without its comments: a property value is
    // metadata, not prose, and a comment is text the note deliberately hides (ADR-0026). Both masks keep
    // the note's length, so nothing else about the match changes.
    const title = norm(n.title), body = indexableText(n.content).toLowerCase(), folder = n.folder.toLowerCase();
    if (p.tags.length && !p.tags.every((t) => tagsIn(n.content).includes(t))) return false;
    // The query keeps a path's case so a person sees what they typed; the comparison is the part that
    // does not care about case, because a folder in the tree and a name typed into a search box are the
    // same name.
    if (p.paths.length && !p.paths.every((f) => {
      const path = f.toLowerCase();
      return folder === path || folder.startsWith(path + "/");
    })) return false;
    for (const w of p.words) {
      // The corpus (v2, matching block) is the spec: every query word must be present as a case-insensitive
      // substring of the title, the body or the folder, so "work" finds "Workflow" and "Homework" and "meet"
      // finds "meeting" while he types.
      if (title.includes(w) || body.includes(w) || folder.includes(w)) continue;
      // A word ending in a plural s also matches the singular, as a whole word: "meetings" finds a note that
      // says "meeting". The fold is deliberate and it is a second, cheaper test on the same text rather
      // than a token pass over it, so a query that already matched costs nothing extra.
      const stem = pluralStem(w);
      if (stem !== w && (hasWord(title, stem) || hasWord(body, stem) || hasWord(folder, stem))) continue;
      return false;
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
