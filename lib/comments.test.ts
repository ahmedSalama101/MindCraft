import { describe, expect, it } from "vitest";
import { commentsIn, maskComments } from "./comments";
import { renderMarkdown } from "./markdown";
import type { Note } from "./notes";

const NOTES: Note[] = [{ id: "a1", title: "Ideas", folder: "", content: "", created: 0, updated: 0 }];

describe("maskComments", () => {
  it("replaces a comment with spaces and keeps the note's length", () => {
    const src = "shown %%hidden%% shown";
    const masked = maskComments(src);
    expect(masked.length).toBe(src.length);
    expect(masked).not.toContain("hidden");
    expect(masked.indexOf("shown")).toBe(0);
    expect(masked.lastIndexOf("shown")).toBe(src.lastIndexOf("shown"));
  });

  it("masks a block comment across lines and keeps every newline", () => {
    const src = "before\n%%\nhidden\nlines\n%%\nafter\n";
    const masked = maskComments(src);
    expect(masked.length).toBe(src.length);
    expect((masked.match(/\n/g) ?? []).length).toBe((src.match(/\n/g) ?? []).length);
    expect(masked).not.toContain("hidden");
    expect(masked).toContain("after");
  });

  it("leaves `%%` inside a fenced block, an indented block and a code span alone", () => {
    const fenced = "```\n%%keep me%%\n```\n";
    expect(maskComments(fenced)).toBe(fenced);
    const span = "a `%%keep%%` b";
    expect(maskComments(span)).toBe(span);
    const indented = "text\n\n    %%keep%%\n";
    expect(maskComments(indented)).toBe(indented);
  });

  it("leaves an unclosed marker visible rather than hiding the rest of the note", () => {
    const src = "before %%never closed\nand more text\n";
    expect(maskComments(src)).toBe(src);
  });

  it("costs nothing on a note that has no comment", () => {
    const src = "# A note\n\nwith no comments at all\n";
    expect(maskComments(src)).toBe(src);
  });
});

describe("commentsIn", () => {
  it("lists the comment text without the markers", () => {
    expect(commentsIn("a %%one%% b %%two%% c")).toEqual(["one", "two"]);
  });
});

describe("renderMarkdown: comments", () => {
  it("does not draw a comment", () => {
    const html = renderMarkdown("shown %%hidden%% shown", NOTES);
    expect(html).toContain("shown");
    expect(html).not.toContain("hidden");
  });

  it("does not draw a block comment either", () => {
    const html = renderMarkdown("before\n\n%%\nhidden paragraph\n%%\n\nafter\n", NOTES);
    expect(html).toContain("before");
    expect(html).toContain("after");
    expect(html).not.toContain("hidden paragraph");
  });

  it("still shows `%%` in a code block, because there it is code", () => {
    const html = renderMarkdown("```\n%%literal%%\n```\n", NOTES);
    expect(html).toContain("%%literal%%");
  });
});
