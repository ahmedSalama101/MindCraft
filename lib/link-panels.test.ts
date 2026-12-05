import { describe, expect, it } from "vitest";
import { outboundLinks, unlinkedMentions } from "./link-panels";
import type { Note } from "./notes";

const note = (id: string, title: string, content = ""): Note => ({
  id, title, folder: "", content, created: 1, updated: 1,
});

describe("the links a note makes", () => {
  it("lists them in the order they appear, once each, with the note they land on", () => {
    const alpha = note("a", "Alpha");
    const beta = note("b", "Beta");
    const source = note("s", "Source", "see [[Beta]] and [[Alpha]] and [[Beta]] again");
    expect(outboundLinks([alpha, beta, source], source).map((l) => [l.title, l.note?.id ?? null])).toEqual([
      ["Beta", "b"],
      ["Alpha", "a"],
    ]);
  });

  it("keeps a target with no note, so a link to something unwritten is visible", () => {
    const source = note("s", "Source", "[[Not written yet]]");
    expect(outboundLinks([source], source)).toEqual([{ title: "Not written yet", note: null }]);
  });

  it("ignores a link inside code, which is not a link the reader sees", () => {
    const source = note("s", "Source", "```\n[[Inside code]]\n```\n");
    expect(outboundLinks([source], source)).toEqual([]);
  });
});

describe("mentions that are not links", () => {
  const target = note("t", "Reading list", "# Reading list\n");
  const other = (id: string, content: string) => note(id, `Other ${id}`, content);

  it("finds a note that names this one in plain text", () => {
    const notes = [target, other("x", "put it on the reading list tonight")];
    expect(unlinkedMentions(notes, target).map((n) => n.id)).toEqual(["x"]);
  });

  it("does not count a note that already links here: that is a backlink", () => {
    const notes = [target, other("x", "see [[Reading list]]")];
    expect(unlinkedMentions(notes, target)).toEqual([]);
  });

  it("does not count a mention inside code, or inside an alias", () => {
    const notes = [target, other("x", "`Reading list`\n\n[[Something|Reading list]]")];
    expect(unlinkedMentions(notes, target)).toEqual([]);
  });

  it("matches whole words only, and never the note itself", () => {
    const notes = [target, other("x", "reading lists are long")];
    expect(unlinkedMentions(notes, target)).toEqual([]);
  });

  it("finds a title broken across a line break", () => {
    const notes = [target, other("x", "put it on the reading\nlist tonight")];
    expect(unlinkedMentions(notes, target).map((n) => n.id)).toEqual(["x"]);
  });

  it("still does not count a line-broken title inside code", () => {
    const notes = [target, other("x", "```\nreading\nlist\n```\n")];
    expect(unlinkedMentions(notes, target)).toEqual([]);
  });

  it("says nothing for a title too short to mean anything", () => {
    const short = note("s", "a");
    const notes = [short, other("x", "a note about a thing")];
    expect(unlinkedMentions(notes, short)).toEqual([]);
  });
});
