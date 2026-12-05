import { describe, expect, it } from "vitest";
import { headingsIn } from "./headings";
import { linkSuggestions } from "./link-suggest";
import type { Note } from "./notes";

const note = (id: string, title: string, content = ""): Note => ({
  id, title, folder: "", content, created: 1, updated: 1,
});

describe("the outline's headings", () => {
  it("lists the headings a reader can see, with their offsets", () => {
    const content = "# One\n\ntext\n\n## Two\n";
    expect(headingsIn(content)).toEqual([
      { text: "One", level: 1, offset: 0 },
      { text: "Two", level: 2, offset: 13 },
    ]);
  });

  it("does not list a heading inside a fenced code block", () => {
    // The bug this replaces: the outline offered "# not a heading" and jumping to it landed on a line the
    // note does not render as a heading.
    const content = "# Real\n\n```sh\n# not a heading\n```\n\n## After\n";
    expect(headingsIn(content).map((h) => h.text)).toEqual(["Real", "After"]);
  });

  it("lists h5 and h6 as well, so a deep outline is not cut off at four", () => {
    const content = "##### Five\n\n###### Six\n";
    expect(headingsIn(content)).toEqual([
      { text: "Five", level: 5, offset: 0 },
      { text: "Six", level: 6, offset: 12 },
    ]);
  });

  it("drops the closing run of hashes, which is punctuation and not the heading's name", () => {
    const content = "## Title ##\n\n# Two ###\n\n####### seven is not a heading\n";
    expect(headingsIn(content).map((h) => [h.text, h.level])).toEqual([
      ["Title", 2],
      ["Two", 1],
    ]);
  });

  it("keeps a hash that is part of the words", () => {
    expect(headingsIn("# C#\n\n# Issue #12\n").map((h) => h.text)).toEqual(["C#", "Issue #12"]);
  });

  it("does not list a heading inside an HTML comment either", () => {
    expect(headingsIn("# Shown\n<!--\n# hidden\n-->\n").map((h) => h.text)).toEqual(["Shown"]);
  });
});

describe("what the [[ autocomplete offers", () => {
  const notes = [note("a", "Alpha", "# First\n## Second\n"), note("b", "Beta", ""), note("c", "Alphabet soup", "")];

  it("offers matching titles, not the note being edited", () => {
    expect(linkSuggestions(notes, "b", "alp").map((s) => s.label)).toEqual(["Alpha", "Alphabet soup", "Alpha with different text"]);
  });

  it("offers the headings of a named note after a #", () => {
    const rows = linkSuggestions(notes, "b", "Alpha#");
    expect(rows.map((r) => r.label)).toEqual(["First", "Second"]);
    expect(rows[0].insert).toBe("Alpha#First");
  });

  it("filters those headings by what is typed after the #", () => {
    expect(linkSuggestions(notes, "b", "Alpha#sec").map((r) => r.insert)).toEqual(["Alpha#Second"]);
  });

  it("does not offer a heading that only exists inside a code block", () => {
    const withCode = [note("a", "Code", "```\n# fake\n```\n# real\n")];
    expect(linkSuggestions(withCode, "b", "Code#").map((r) => r.insert)).toEqual(["Code#real"]);
  });

  it("marks only the alias row as caret-before-the-brackets", () => {
    const rows = linkSuggestions(notes, "b", "Alpha");
    const alias = rows.find((r) => r.key.endsWith("|alias"))!;
    expect(alias.insert).toBe("Alpha|");
    expect(alias.caretBeforeClose).toBe(true);
    // Every other row ends the link: typing after it must not land inside the brackets.
    for (const row of rows.filter((r) => !r.key.endsWith("|alias"))) {
      expect(row.caretBeforeClose, row.key).toBeFalsy();
    }
  });

  it("offers nothing when the query matches nothing", () => {
    expect(linkSuggestions(notes, "b", "zzz")).toEqual([]);
  });
});
