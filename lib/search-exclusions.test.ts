import { describe, expect, it } from "vitest";
import { indexableText } from "./index-text";
import { snippet } from "./notes";
import { runSearch } from "./search";
import type { Note } from "./notes";

const note = (over: Partial<Note>): Note => ({ id: "a1", title: "Note", folder: "", content: "", created: 0, updated: 0, ...over });

describe("indexableText", () => {
  it("keeps the note's length, so a snippet offset still points at the same character", () => {
    const content = "---\ntitle: Hidden\n---\n\nbody words here %%and a comment%%\n";
    const text = indexableText(content);
    expect(text.length).toBe(content.length);
    expect(text.indexOf("body words")).toBe(content.indexOf("body words"));
  });

  it("drops both the frontmatter block and the comments", () => {
    const text = indexableText("---\nsecret: yes\n---\n\nvisible %%hidden%%\n");
    expect(text).not.toContain("secret");
    expect(text).not.toContain("hidden");
    expect(text).toContain("visible");
  });
});

describe("runSearch: what a note is searched for", () => {
  const notes = [
    note({ id: "a1", title: "Front", content: "---\nproject: lighthouse\n---\n\nordinary body\n" }),
    note({ id: "b2", title: "Comment", content: "visible text %%lighthouse keeper%%\n" }),
    note({ id: "c3", title: "Body", content: "the lighthouse is here\n" }),
  ];

  it("does not match a word that only appears in the frontmatter", () => {
    expect(runSearch(notes, "lighthouse").map((n) => n.id)).toEqual(["c3"]);
  });

  it("does not match a word that only appears in a comment", () => {
    expect(runSearch(notes, "keeper")).toEqual([]);
  });

  it("still matches the body of a note that has both", () => {
    expect(runSearch(notes, "ordinary").map((n) => n.id)).toEqual(["a1"]);
    expect(runSearch(notes, "visible").map((n) => n.id)).toEqual(["b2"]);
  });
});

describe("snippet: what a result quotes", () => {
  it("never quotes a comment", () => {
    const text = snippet("shown text %%secret words%% and more\n", "shown");
    expect(text).toContain("shown");
    expect(text).not.toContain("secret");
  });

  it("never starts inside the frontmatter block", () => {
    const content = "---\ntitle: Hi\n---\n\nThe body starts here.\n";
    const text = snippet(content, "body");
    expect(text).toContain("body starts here");
    expect(text).not.toContain("title:");
  });

  it("cuts from the match, not from the top of the note", () => {
    const content = "x".repeat(200) + " the needle " + "y".repeat(200);
    expect(snippet(content, "needle")).toContain("needle");
  });
});
