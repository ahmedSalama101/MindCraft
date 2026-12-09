import { describe, expect, it } from "vitest";
import { blankFrontmatter, frontmatterGaps, parseFrontmatter, parseProperties, renderProperties } from "./frontmatter";
import { renderMarkdown } from "./markdown";
import type { Note } from "./notes";

const NOTES: Note[] = [{ id: "a1", title: "Ideas", folder: "", content: "", created: 0, updated: 0 }];

describe("parseFrontmatter: the block at the top of a note", () => {
  it("splits the block off the body and keeps every offset honest", () => {
    const content = "---\ntitle: Hi\n---\n\n# Body\n";
    const fm = parseFrontmatter(content)!;
    expect(fm.properties).toEqual([{ key: "title", values: ["Hi"] }]);
    expect(fm.body).toBe("\n# Body\n");
    expect(content.slice(fm.bodyStart)).toBe(fm.body);
    expect(fm.raw).toBe("---\ntitle: Hi\n---\n");
  });

  it("reads a quoted value, an inline list and a block list", () => {
    const fm = parseFrontmatter('---\ntitle: "Hi there"\ntags: [a, b]\naliases:\n  - one\n  - two\n---\nbody\n')!;
    expect(fm.properties).toEqual([
      { key: "title", values: ["Hi there"] },
      { key: "tags", values: ["a", "b"] },
      { key: "aliases", values: ["one", "two"] },
    ]);
  });

  it("keeps a `#tag` value and drops a trailing comment, the way YAML does", () => {
    expect(parseProperties(["tags: #work", "owner: me # not part of it"])).toEqual([
      { key: "tags", values: ["#work"] },
      { key: "owner", values: ["me"] },
    ]);
  });

  it("does not model a nested map, and does not let it eat the pairs around it", () => {
    expect(parseProperties(["title: Hi", "meta:", "  nested: x", "done: yes"])).toEqual([
      { key: "title", values: ["Hi"] },
      { key: "meta", values: [] },
      { key: "done", values: ["yes"] },
    ]);
  });

  it("accepts `...` as the closing line, which YAML allows", () => {
    expect(parseFrontmatter("---\ntitle: Hi\n...\nbody\n")?.body).toBe("body\n");
  });

  it("is not frontmatter when the block is never closed", () => {
    // A note that opens with a rule and no second one is a note with a rule: reading the whole file as
    // properties would swallow the note.
    expect(parseFrontmatter("---\njust a note\n\nwith a rule at the top\n")).toBeNull();
  });

  it("is not frontmatter when the delimiter is not the first line", () => {
    expect(parseFrontmatter("\n---\ntitle: Hi\n---\n")).toBeNull();
    expect(parseFrontmatter("text\n---\ntitle: Hi\n---\n")).toBeNull();
  });

  it("keeps a block with no pairs, so the delimiters are still not drawn", () => {
    const fm = parseFrontmatter("---\n---\nbody\n")!;
    expect(fm.properties).toEqual([]);
    expect(fm.body).toBe("body\n");
  });

  it("leaves the note's own text alone: nothing here writes to a note", () => {
    const content = "---\ntitle: Hi\n---\nbody\n";
    parseFrontmatter(content);
    expect(content).toBe("---\ntitle: Hi\n---\nbody\n");
  });
});

describe("blankFrontmatter: the same note with the block masked", () => {
  it("keeps the length, so every offset still points at the same character", () => {
    const content = "---\ntitle: Hi\n---\nbody\n";
    const blank = blankFrontmatter(content);
    expect(blank.length).toBe(content.length);
    expect(blank.indexOf("body")).toBe(content.indexOf("body"));
    expect(blank).not.toContain("title");
  });

  it("leaves a note without frontmatter untouched", () => {
    const content = "# Title\n\ntext\n";
    expect(blankFrontmatter(content)).toBe(content);
  });
});

describe("renderProperties", () => {
  it("escapes a key and a value, because a property is text and never markup", () => {
    const html = renderProperties([{ key: "<b>k</b>", values: ['<img src=x onerror="alert(1)">'] }]);
    expect(html).not.toContain("<b>");
    expect(html).not.toContain("<img");
    expect(html).toContain("&lt;b&gt;k&lt;/b&gt;");
  });

  it("says a value is empty instead of drawing nothing", () => {
    expect(renderProperties([{ key: "meta", values: [] }])).toContain("property-empty");
  });

  it("draws nothing for no properties", () => {
    expect(renderProperties([])).toBe("");
  });
});

describe("renderMarkdown: a note with frontmatter", () => {
  it("draws the properties and no setext heading", () => {
    const html = renderMarkdown("---\ntitle: Hi\ncount: 3\n---\n\nBody text\n", NOTES);
    expect(html).toContain('class="properties"');
    expect(html).toContain("title");
    expect(html).toContain("Hi");
    expect(html).toContain("Body text");
    // The bug this replaces: the closing `---` and the key line came out as an <h2> reading "title: Hi".
    expect(html).not.toContain("title: Hi");
    expect(html).not.toContain("<hr");
  });

  it("renders the body's own markdown after the block", () => {
    const html = renderMarkdown("---\ntags: [a]\n---\n\n## Heading\n\n- one\n", NOTES);
    expect(html).toContain('id="h-heading"');
    expect(html).toContain("<li>one</li>");
  });

  it("leaves a horizontal rule in the body of a note that has no frontmatter", () => {
    const html = renderMarkdown("text\n\n---\n\nmore\n", NOTES);
    expect(html).toContain("<hr");
    expect(html).not.toContain('class="properties"');
  });
});

describe("frontmatterGaps: what the panel cannot show, said in words", () => {
  it("finds nothing in a block it reads completely", () => {
    expect(frontmatterGaps("---\ntitle: Hi\ntags:\n  - a\n  - b\n# a comment\n\n---\nbody\n")).toEqual({
      unreadable: 0,
      sample: "",
      unclosed: false,
    });
  });

  it("finds nothing in a note with no block, so a horizontal rule is not a gap", () => {
    expect(frontmatterGaps("text\n\n---\n\nmore\n")).toEqual({ unreadable: 0, sample: "", unclosed: false });
  });

  it("counts a nested map, which is kept in the note and has no row", () => {
    const gaps = frontmatterGaps("---\ntitle: Hi\nauthor:\n  name: Sam\n  role: writer\n---\nbody\n");
    expect(gaps.unreadable).toBe(2);
    expect(gaps.sample).toBe("name: Sam");
    expect(gaps.unclosed).toBe(false);
  });

  it("counts the lines of a multi-line value, and says which one it starts at", () => {
    const gaps = frontmatterGaps("---\nnotes: |\n  first line\n  second line\n---\nbody\n");
    expect(gaps.unreadable).toBe(2);
    expect(gaps.sample).toBe("first line");
  });

  it("counts a JSON block, which Obsidian would read as YAML", () => {
    const gaps = frontmatterGaps('---\n{ "tags": ["journal"] }\n---\nbody\n');
    expect(gaps.unreadable).toBe(1);
    expect(gaps.sample).toBe('{ "tags": ["journal"] }');
  });

  it("counts a list item that belongs to no property", () => {
    const gaps = frontmatterGaps("---\n- stray\ntitle: Hi\n---\nbody\n");
    expect(gaps.unreadable).toBe(1);
    expect(gaps.sample).toBe("- stray");
  });

  it("says a block that never closes is unclosed rather than empty", () => {
    const gaps = frontmatterGaps("---\ntitle: Hi\n\nno close anywhere\n");
    expect(gaps).toEqual({ unreadable: 0, sample: "", unclosed: true });
  });

  it("keeps a long offending line short enough to quote", () => {
    const gaps = frontmatterGaps(`---\n${"x".repeat(200)}\n---\nbody\n`);
    expect(gaps.unreadable).toBe(1);
    expect(gaps.sample.length).toBe(60);
  });
});
