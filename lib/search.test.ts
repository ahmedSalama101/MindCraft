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

  it("treats an unknown prefix as an ordinary word", () => {
    const q = parseQuery("date:2026 tag:");
    expect(q.words).toEqual(["date:2026", "tag:"]);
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
