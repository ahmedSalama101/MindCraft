import { describe, expect, it } from "vitest";
import { parseTagSuggestions, tagRequest, tagsLine, withTags, TAG_SUGGEST_LIMITS } from "./auto-tags";
import type { Note } from "./notes";
import { tagsIn, frontmatterTags } from "./tags";

const mk = (over: Partial<Note>): Note => ({ id: "a1", title: "A note", folder: "", content: "", created: 0, updated: 0, ...over });

describe("the tags a reply proposes", () => {
  it("reads one name per line, with or without the hash, and in any script", () => {
    expect(parseTagSuggestions("#Work\n- ideas/read\n`مشاريع`\n1. reading-list\n")).toEqual([
      "work", "ideas/read", "مشاريع", "reading-list",
    ]);
  });

  it("lowercases, and drops a name the note already has", () => {
    expect(parseTagSuggestions("WORK\nwork\nideas", ["work"])).toEqual(["ideas"]);
  });

  it("drops anything the app's own scanner would not read as one tag", () => {
    const long = "a".repeat(61);
    expect(parseTagSuggestions(`two words\ntag.with.dot\n${long}\n(work)\n#ideas/read\n`)).toEqual(["ideas/read"]);
  });

  it("keeps one copy of a repeated name and stops at the cap", () => {
    expect(parseTagSuggestions("a\na\nb\n")).toEqual(["a", "b"]);
    const many = Array.from({ length: 9 }, (_, i) => `tag${i}`).join("\n");
    expect(parseTagSuggestions(many)).toHaveLength(TAG_SUGGEST_LIMITS.maxTags);
  });

  it("takes NONE for an answer", () => {
    expect(parseTagSuggestions("NONE")).toEqual([]);
    expect(parseTagSuggestions("none\n")).toEqual([]);
  });

  it("proposes only names that are tags by the same rule the note is read with", () => {
    for (const name of parseTagSuggestions("work\nideas/read\nمشاريع\nreading-list")) {
      expect(tagsIn(`#${name}`)).toEqual([name]);
    }
  });
});

describe("writing the chosen tags into a note", () => {
  it("puts them in the note's own tags property and leaves its text alone", () => {
    const before = "# Groceries\n\n- milk\n";
    const out = withTags(before, ["work", "food"]);
    expect(frontmatterTags(out)).toEqual(["work", "food"]);
    expect(out.endsWith("# Groceries\n\n- milk\n")).toBe(true);
    expect(out).not.toContain("#work");
  });

  it("merges into the list the note already has rather than replacing it", () => {
    const out = withTags("---\ntags: [old]\n---\nBody\n", ["new"]);
    expect(frontmatterTags(out)).toEqual(["old", "new"]);
    expect(out.endsWith("Body\n")).toBe(true);
  });

  it("keeps the note's own spelling of the key instead of growing a second list", () => {
    const out = withTags("---\ntag: [a]\n---\nB\n", ["b"]);
    expect(frontmatterTags(out)).toEqual(["a", "b"]);
    expect(out.match(/^tags?:/gm)).toEqual(["tag:"]);
  });

  it("does not write a name the note already carries, in its text or in its property", () => {
    expect(withTags("# T\n\n#work\n", ["work"])).toBe("# T\n\n#work\n");
    expect(frontmatterTags(withTags("---\ntags: [a]\n---\nB\n", ["a"]))).toEqual(["a"]);
    const mixed = withTags("# T\n\n#work\n", ["work", "food"]);
    expect(frontmatterTags(mixed)).toEqual(["food"]);
    expect(mixed).toContain("#work\n");
  });

  it("gives a note with no block one at the top, and the reader finds the tags", () => {
    const out = withTags("", ["work"]);
    expect(out.startsWith("---\n")).toBe(true);
    expect(tagsIn(out, frontmatterTags(out))).toEqual(["work"]);
  });

  it("formats a line the way a person writes one", () => {
    expect(tagsLine(["a", "b/c"])).toBe("#a #b/c");
  });
});

describe("the request a tag suggestion carries", () => {
  it("names the tags already there, and sends the visible text only", () => {
    const note = mk({ title: "Groceries", content: "---\ntags: food\n---\n\n# Groceries\n\nmilk and bread\n\n%%private%%\n" });
    const request = tagRequest(note, ["food"]);
    expect(request).toContain("Already tagged: #food");
    expect(request).toContain("milk and bread");
    expect(request).not.toContain("private");
    expect(request).not.toContain("tags: food");
  });

  it("caps the text it carries", () => {
    const note = mk({ content: "x".repeat(TAG_SUGGEST_LIMITS.maxContentChars * 2) });
    const request = tagRequest(note, []);
    expect(request).toContain("Already tagged: none");
    expect(request.length).toBeLessThan(TAG_SUGGEST_LIMITS.maxContentChars + 400);
  });
});
