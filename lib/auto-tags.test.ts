import { describe, expect, it } from "vitest";
import { TAG_SUGGEST_LIMITS, parseTagSuggestions, tagRequest, tagsLine, withTags } from "./auto-tags";
import type { Note } from "./notes";
import { tagsIn } from "./tags";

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
  it("appends one tag line and leaves everything before it untouched", () => {
    const before = "# Groceries\n\n- milk\n";
    expect(withTags(before, ["work", "food"])).toBe("# Groceries\n\n- milk\n\n#work #food\n");
  });

  it("does not write a name the note already carries", () => {
    expect(withTags("# T\n\n#work\n", ["work", "food"])).toBe("# T\n\n#work\n\n#food\n");
    expect(withTags("# T\n\n#work\n", ["work"])).toBe("# T\n\n#work\n");
  });

  it("writes a tag line into a note that is empty", () => {
    expect(withTags("", ["work"])).toBe("#work\n");
  });

  it("writes tags the note's own reader finds", () => {
    expect(tagsIn(withTags("# T\n\nwords\n", ["ideas/read", "مشاريع"]))).toEqual(["ideas/read", "مشاريع"]);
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
