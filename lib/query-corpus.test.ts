/** The query corpus, run against the client.
 *
 *  docs/query-corpus.json is the single specification of what a query means, and its own `consumers`
 *  section says the client test loads this file and asserts `parseQuery` against its parse cases and
 *  `runSearch` ids against its match cases. This file is that test.
 *
 *  It asserts every case the corpus holds, not a chosen few. Corpus v2 (2026-12-05) states the matching
 *  rule once: a query word is a case-insensitive substring of the title, the body or the folder, and a word
 *  ending in a plural s also matches the singular. Version 1 asserted whole-word matching, which the owner
 *  withdrew: he wants the notes containing the letters he types to appear as he types.
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { parseQuery, runSearch } from "./search";
import type { Note } from "./notes";

type ParseCase = { id: string; query: string; expect: { text: string; tags: string[]; paths: string[] } };
type Doc = { id: string; title: string; content: string; folder: string };
type MatchCase = { id: string; query: string; expectIds: string[] };
type Corpus = { parseCases: ParseCase[]; matchCases: MatchCase[]; documents: Doc[] };

// Read from the project root rather than import.meta.url: the tests run in jsdom, where import.meta.url
// is not a file URL. Vitest runs with the project root as the working directory.
const corpus = JSON.parse(readFileSync(join(process.cwd(), "docs", "query-corpus.json"), "utf8")) as Corpus;
/** The corpus documents, as notes the search can run over. The corpus ids are the note ids, so a failing
 *  assertion reads the way the corpus reads. */
const notes: Note[] = corpus.documents.map((d) => ({
  id: d.id, title: d.title, content: d.content, folder: d.folder, created: 1, updated: 1,
}));
/** The corpus writes the text a query keeps as one string: bare words and quoted phrases, in that order. */
const textOf = (q: { words: string[]; exact: string[] }) =>
  [...q.words, ...q.exact.map((e) => `"${e}"`)].join(" ").trim();

describe("query corpus: every parse case", () => {
  for (const c of corpus.parseCases) {
    it(`${c.id}: "${c.query}" parses as the corpus says`, () => {
      const p = parseQuery(c.query);
      expect(textOf(p)).toBe(c.expect.text);
      expect(p.tags).toEqual(c.expect.tags);
      expect(p.paths).toEqual(c.expect.paths);
    });
  }
});

describe("query corpus: every match case", () => {
  for (const c of corpus.matchCases) {
    it(`${c.id}: "${c.query}" returns the documents the corpus names`, () => {
      expect(runSearch(notes, c.query).map((n) => n.id).sort()).toEqual([...c.expectIds].sort());
    });
  }
});
