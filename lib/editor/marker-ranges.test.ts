import { describe, expect, it } from "vitest";
import { preview } from "./marker-ranges";

/** What the preview would hide, as the text it would take away - which is the only thing a reader can check. */
const hidden = (text: string, active: number[] = []) =>
  preview(text, new Set(active)).hide.map((marker) => text.slice(marker.from, marker.to));
const shown = (text: string, active: number[] = []) =>
  preview(text, new Set(active)).style.map((span) => text.slice(span.from, span.to));

describe("preview: markers are hidden on the lines the caret is not on", () => {
  it("hides a heading's hashes and the space after them", () => {
    expect(hidden("# Title\n\nbody")).toEqual(["# "]);
    expect(hidden("### Deeper")).toEqual(["### "]);
  });

  it("shows them again on the line the caret is on", () => {
    expect(hidden("# Title\n\nbody", [0])).toEqual([]);
    expect(hidden("# Title\n\nbody", [2])).toEqual(["# "]);
  });

  it("does not read a hashtag as a heading", () => {
    expect(hidden("#hashtag and #two")).toEqual([]);
  });

  it("hides bold, italic, code, link and wikilink markers", () => {
    expect(hidden("a **bold** b")).toEqual(["**", "**"]);
    expect(shown("a **bold** b")).toEqual(["bold"]);
    expect(hidden("an *italic* word")).toEqual(["*", "*"]);
    expect(hidden("use `code` here")).toEqual(["`", "`"]);
    expect(shown("use `code` here")).toEqual(["code"]);
    expect(hidden("[text](https://example.com)")).toEqual(["[", "](https://example.com)"]);
    expect(shown("[text](https://example.com)")).toEqual(["text"]);
    expect(hidden("see [[Ideas]]")).toEqual(["[[", "]]"]);
    expect(shown("see [[Ideas]]")).toEqual(["Ideas"]);
  });

  it("shows the alias of a wikilink that has one, and hides the target", () => {
    expect(hidden("see [[Ideas|an idea]]")).toEqual(["[[", "Ideas|", "]]"]);
    expect(shown("see [[Ideas|an idea]]")).toEqual(["an idea"]);
  });

  it("leaves underscores inside a word alone", () => {
    expect(hidden("call my_var_name now")).toEqual([]);
    expect(hidden("__strong__")).toEqual(["__", "__"]);
  });

  it("leaves the text of a code fence and its fences alone", () => {
    const note = "```js\nconst a = **b**;\n```";
    expect(hidden(note)).toEqual([]);
  });

  it("leaves the frontmatter block alone, and decorates the body after it", () => {
    const note = "---\ntitle: Hi\ntags: [a, b]\n---\n# Real heading";
    expect(hidden(note)).toEqual(["# "]);
  });

  it("handles Arabic text the same way", () => {
    const note = "**عريض** و *مائل* و `كود`";
    expect(hidden(note)).toEqual(["**", "**", "*", "*", "`", "`"]);
    expect(shown(note)).toEqual(["عريض", "مائل", "كود"]);
  });

  it("never hides anything on a line that has no markers", () => {
    expect(hidden("plain words\n\nmore words\n")).toEqual([]);
  });

  it("keeps blank lines and a trailing newline out of it entirely", () => {
    const note = "a\n\n\nb\n";
    const ranges = preview(note).hide;
    expect(ranges).toEqual([]);
    expect(preview(note).headings).toEqual([]);
  });

  it("reports heading levels for the line decoration", () => {
    expect(preview("# a\n## b\n### c").headings).toEqual([
      { line: 0, level: 1 },
      { line: 1, level: 2 },
      { line: 2, level: 3 },
    ]);
  });

  it("leaves an unclosed marker visible rather than swallowing the rest of the line", () => {
    expect(hidden("a **bold that never ends")).toEqual([]);
    expect(hidden("a `code span that never ends")).toEqual([]);
    expect(hidden("a [link that never closes")).toEqual([]);
  });
});

describe("the shapes a line can be", () => {
  const shapes = (text: string) => preview(text).lines;

  it("reads a quote, a bullet, a numbered item and a task", () => {
    expect(shapes("> quoted\n")).toEqual([{ line: 0, kind: "quote" }]);
    expect(shapes("- item\n")).toEqual([{ line: 0, kind: "bullet" }]);
    expect(shapes("2. second\n")).toEqual([{ line: 0, kind: "ordered" }]);
    expect(shapes("- [ ] todo\n")).toEqual([{ line: 0, kind: "task" }]);
    expect(shapes("- [x] done\n")).toEqual([{ line: 0, kind: "taskDone" }]);
  });

  it("hides the marker of each shape and nothing else", () => {
    const hidden = preview("- item\n").hide;
    expect(hidden.map((m) => [m.from, m.to, m.kind])).toEqual([[0, 2, "bullet"]]);
  });

  it("draws a struck run without its tildes", () => {
    const out = preview("a ~~gone~~ b\n");
    expect(out.style).toEqual([{ from: 4, to: 8, kind: "strike" }]);
    expect(out.hide.map((m) => m.kind)).toEqual(["strike", "strike"]);
  });

  it("leaves a task's box alone while its line is being edited", () => {
    expect(preview("- [ ] todo\n", new Set([0])).hide).toEqual([]);
  });

  it("does not read a shape inside a fence", () => {
    expect(preview("```\n- not a list\n```\n").lines).toEqual([]);
  });
});
