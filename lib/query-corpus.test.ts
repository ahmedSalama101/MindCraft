/** The query corpus, run against the client.
 *
 *  docs/query-corpus.json is the single specification of what a query means, and its own `consumers`
 *  section says the client test loads this file and asserts `parseQuery` against its parse cases and
 *  `runSearch` ids against its match cases. This file is that test.
 *
 *  It asserts only the cases the client is expected to satisfy today. The corpus has more, and where the
 *  client is weaker than the API it is weaker on purpose, because the API's engine is
 *  postgres `websearch_to_tsquery('english')` and the client has no stemmer:
 *    - `stem-query-matches` (query "meet" finds "meeting") needs real stemming, which the client does not
 *      have. It handles the plural rule only, which is what the two cases below pin down.
 *  A person notices this the way search always tells on itself: type "meet" in the app and the meeting
 *  notes do not come back until the whole word is typed.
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
const matchCase = (id: string): MatchCase => {
  const found = corpus.matchCases.find((c) => c.id === id);
  if (!found) throw new Error(`the corpus has no match case called "${id}"`);
  return found;
};
const parseCase = (id: string): ParseCase => {
  const found = corpus.parseCases.find((c) => c.id === id);
  if (!found) throw new Error(`the corpus has no parse case called "${id}"`);
  return found;
};

describe("query corpus: parse cases", () => {
  it("tag-operator-deduped: a repeated tag operator names the tag once", () => {
    const c = parseCase("tag-operator-deduped");
    const p = parseQuery(c.query);
    expect(p.tags).toEqual(c.expect.tags);
    expect(p.words).toEqual([]);
    expect(p.paths).toEqual([]);
  });

  it("path-operator-quoted: a quoted path keeps the case it was written in", () => {
    const c = parseCase("path-operator-quoted");
    const p = parseQuery(c.query);
    expect(p.paths).toEqual(c.expect.paths);
    expect(p.words).toEqual([]);
    expect(p.tags).toEqual([]);
  });
});

describe("query corpus: match cases", () => {
  it("plural-query-matches-singular: a plural query finds the singular word", () => {
    const c = matchCase("plural-query-matches-singular");
    expect(runSearch(notes, c.query).map((n) => n.id).sort()).toEqual([...c.expectIds].sort());
  });

  it("stem-not-substring: a word does not match a longer word that starts with it", () => {
    const c = matchCase("stem-not-substring");
    expect(runSearch(notes, c.query).map((n) => n.id).sort()).toEqual([...c.expectIds].sort());
  });
});
