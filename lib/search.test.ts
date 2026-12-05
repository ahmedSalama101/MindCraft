import { describe, expect, it } from "vitest";
import { parseQuery, runSearch, snippetTerm } from "./search";
import type { Note } from "./notes";

const mk = (over: Partial<Note> = {}): Note => ({ id: "a1", title: "Ideas", folder: "", content: "", created: 1, updated: 1, ...over });

const NOTES: Note[] = [
  mk({ id: "a1", title: "Ideas", content: "loose thoughts about #work and building small things" }),
  mk({ id: "b2", title: "Reading list", folder: "Projects", content: "books to read #work #ideas/read" }),
  mk({ id: "c3", title: "مشروع", folder: "عمل", content: "نص عربي عن #مشاريع والتخطيط" }),
  mk({ id: "d4", title: "Meeting notes", folder: "Projects/Deep", content: "budget review with the team" }),
];

describe("parseQuery", () => {
  it("splits plain words, quoted phrases, tags and paths", () => {
    const q = parseQuery('budget "exact phrase" tag:work path:Projects/Deep');
    expect(q.words).toEqual(["budget"]);
    expect(q.exact).toEqual(["exact phrase"]);
    expect(q.tags).toEqual(["work"]);
    // The corpus keeps a path exactly as written; the filter is what ignores case.
    expect(q.paths).toEqual(["Projects/Deep"]);
  });

  it("strips a leading # from a tag and quotes around a value", () => {
    const q = parseQuery('tag:#work path:"Projects"');
    expect(q.tags).toEqual(["work"]);
    expect(q.paths).toEqual(["Projects"]);
  });

  it("treats an unknown prefix as an ordinary word, and a bare operator as nothing", () => {
    const q = parseQuery("date:2026 tag:");
    // `date:` is not an operator this app has, so "date:2026" is a word to search for. `tag:` with nothing
    // after it is a half-typed operator, not a word: searching for the literal "tag:" narrowed the result
    // to notes containing it and returned nothing (query corpus: empty-operator-value).
    expect(q.words).toEqual(["date:2026"]);
    expect(q.tags).toEqual([]);
  });

  it("keeps Arabic words and tags", () => {
    const q = parseQuery("مشروع tag:مشاريع");
    expect(q.words).toEqual(["مشروع"]);
    expect(q.tags).toEqual(["مشاريع"]);
  });

  it("is empty for an empty query", () => {
    expect(parseQuery("   ")).toEqual({ words: [], exact: [], tags: [], paths: [] });
  });
});

describe("runSearch", () => {
  it("returns nothing for an empty query", () => {
    expect(runSearch(NOTES, "")).toEqual([]);
    expect(runSearch(NOTES, "tag:")).toEqual([]);
  });

  it("matches a word in the title, the body or the folder", () => {
    expect(runSearch(NOTES, "ideas").map((n) => n.id)).toEqual(["a1", "b2"]);
    expect(runSearch(NOTES, "budget").map((n) => n.id)).toEqual(["d4"]);
    expect(runSearch(NOTES, "projects").map((n) => n.id)).toEqual(["b2", "d4"]);
  });

  it("requires every plain word to be present", () => {
    expect(runSearch(NOTES, "budget team").map((n) => n.id)).toEqual(["d4"]);
    expect(runSearch(NOTES, "budget books")).toEqual([]);
  });

  it("matches a quoted phrase only as a phrase", () => {
    expect(runSearch(NOTES, '"budget review"').map((n) => n.id)).toEqual(["d4"]);
    expect(runSearch(NOTES, '"review budget"')).toEqual([]);
  });

  it("narrows by tag, and needs all of them", () => {
    expect(runSearch(NOTES, "tag:work").map((n) => n.id)).toEqual(["a1", "b2"]);
    expect(runSearch(NOTES, "tag:work tag:ideas/read").map((n) => n.id)).toEqual(["b2"]);
  });

  it("narrows by path prefix, including nested folders", () => {
    expect(runSearch(NOTES, "path:Projects").map((n) => n.id)).toEqual(["b2", "d4"]);
    expect(runSearch(NOTES, "path:Projects/Deep").map((n) => n.id)).toEqual(["d4"]);
  });

  it("finds Arabic content and Arabic tags", () => {
    expect(runSearch(NOTES, "عربي").map((n) => n.id)).toEqual(["c3"]);
    expect(runSearch(NOTES, "tag:مشاريع").map((n) => n.id)).toEqual(["c3"]);
  });

  it("combines a word with a tag", () => {
    expect(runSearch(NOTES, "building tag:work").map((n) => n.id)).toEqual(["a1"]);
    expect(runSearch(NOTES, "building tag:ideas/read")).toEqual([]);
  });
});

describe("snippetTerm", () => {
  it("prefers the first quoted phrase, then the first word", () => {
    expect(snippetTerm('x "exact phrase" y')).toBe("exact phrase");
    expect(snippetTerm("x y")).toBe("x");
    expect(snippetTerm("tag:work")).toBe("");
  });
});

describe("a bare word with punctuation in it", () => {
  // Regression from the corpus work: the text side is compared word by word, so a query word that
  // carries its own punctuation stopped matching anything. These all matched before the corpus change
  // and must keep matching: a person types what they see.
  const DOCS: Note[] = [
    mk({ id: "p1", title: "Sprint follow-up", content: "sent on 2026-12-05, tagged v1.2" }),
    mk({ id: "p2", title: "Changelog", content: "v1.2 is out. don't forget to read it" }),
  ];

  it("finds a hyphenated word", () => {
    expect(runSearch(DOCS, "follow-up").map((n) => n.id)).toEqual(["p1"]);
  });

  it("finds an ISO date", () => {
    expect(runSearch(DOCS, "2026-12-05").map((n) => n.id)).toEqual(["p1"]);
  });

  it("finds a version number with a dot in it", () => {
    expect(runSearch(DOCS, "v1.2").map((n) => n.id)).toEqual(["p1", "p2"]);
  });

  it("finds an apostrophe word", () => {
    expect(runSearch(DOCS, "don't").map((n) => n.id)).toEqual(["p2"]);
  });

  it("still finds the plain number on its own", () => {
    expect(runSearch(DOCS, "2026").map((n) => n.id)).toEqual(["p1"]);
  });

  it("still finds a quoted phrase with punctuation in it", () => {
    expect(runSearch(DOCS, '"follow-up"').map((n) => n.id)).toEqual(["p1"]);
  });
});

describe("letters-first live search", () => {
  // The owner's ruling: the notes that contain the words or the letters in the search box appear as he
  // types. A bare term is a substring of the note, not a whole word.
  const DOCS: Note[] = [
    mk({ id: "w1", title: "Workflow ideas", content: "how the pipeline could look" }),
    mk({ id: "w2", title: "Homework", content: "maths for Tuesday" }),
    mk({ id: "w3", title: "Standup", content: "working on it, nothing blocked" }),
    mk({ id: "w4", title: "Meeting notes", content: "the meeting agenda" }),
    mk({ id: "w5", title: "Errands", content: "buy milk" }),
  ];

  it("finds the letters inside longer words", () => {
    expect(runSearch(DOCS, "work").map((n) => n.id)).toEqual(["w1", "w2", "w3"]);
  });

  it("finds a prefix of a word as he types", () => {
    expect(runSearch(DOCS, "meet").map((n) => n.id)).toEqual(["w4"]);
  });

  it("finds nothing when the letters are not there", () => {
    expect(runSearch(DOCS, "xyz")).toEqual([]);
  });
});
