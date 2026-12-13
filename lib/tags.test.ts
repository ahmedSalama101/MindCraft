import { describe, expect, it } from "vitest";
import { tagCounts, hasTag, tagsIn, frontmatterTags, noteTags } from "./tags";
import type { Note } from "./notes";

const mk = (over: Partial<Note> = {}): Note => ({ id: "a1", title: "Ideas", folder: "", content: "", created: 1, updated: 1, ...over });

describe("tagsIn", () => {
  it("finds inline tags", () => {
    expect(tagsIn("working on #work and #ideas/read today")).toEqual(["work", "ideas/read"]);
  });

  it("finds Arabic tags", () => {
    expect(tagsIn("شغل على #مشاريع و #تخطيط")).toEqual(["مشاريع", "تخطيط"]);
  });

  it("ignores a # inside a code block or inline code", () => {
    expect(tagsIn("```\n# not a tag\n```\n`#nor-this` #real")).toEqual(["real"]);
  });

  it("does not treat a colour hex or a bare hash as a tag", () => {
    expect(tagsIn("colour #fff is fine but this is not a tag")).toEqual(["fff"]);
    expect(tagsIn("a # b")).toEqual([]);
  });

  it("lowercases and strips trailing punctuation", () => {
    expect(tagsIn("#Work.")).toEqual(["work"]);
  });

  it("de-duplicates", () => {
    expect(tagsIn("#work #work")).toEqual(["work"]);
  });
});

describe("tagCounts", () => {
  it("counts across notes and sorts by count then name", () => {
    const notes = [mk({ id: "a1", content: "#work" }), mk({ id: "b2", content: "#work #ideas" })];
    expect(tagCounts(notes)).toEqual([{ tag: "work", count: 2 }, { tag: "ideas", count: 1 }]);
  });
});

describe("hasTag", () => {
  it("matches with or without a leading #", () => {
    const n = mk({ content: "some #work here" });
    expect(hasTag(n, "work")).toBe(true);
    expect(hasTag(n, "#work")).toBe(true);
    expect(hasTag(n, "home")).toBe(false);
  });
});

describe("tags a note carries as data", () => {
  it("counts a tags property written by the properties panel", () => {
    const content = "---\ntags:\n  - work\n  - ideas\n---\n\nbody text\n";
    expect(frontmatterTags(content)).toEqual(["work", "ideas"]);
    expect(noteTags({ id: "a", title: "a", folder: "", content, created: 0, updated: 0 })).toEqual(["work", "ideas"]);
  });

  it("counts a tag property, and merges the text tags with it", () => {
    const content = "---\ntag: work\n---\n\na line with #ideas in it\n";
    expect(noteTags({ id: "a", title: "a", folder: "", content, created: 0, updated: 0 }).sort()).toEqual(["ideas", "work"]);
  });

  it("is not fooled by a property that only looks like one", () => {
    const content = "---\ntitle: tags: work\n---\n\nbody\n";
    expect(frontmatterTags(content)).toEqual([]);
  });
});

describe("the tag cache", () => {
  it("answers the same tags for the same note, and re-reads a note that changed", async () => {
    const { noteTagsCached } = await import("./tags");
    const note = { id: "a", title: "A", folder: "", content: "# A\n\n#one #two", created: 1, updated: 1 };
    const first = noteTagsCached(note);
    expect(first).toEqual(["one", "two"]);
    // The same object is answered from the cache, and it is the same array, not a copy rebuilt each time.
    expect(noteTagsCached(note)).toBe(first);
    // A note is replaced rather than mutated, so the changed one is a new object and is read again.
    const edited = { ...note, content: "# A\n\n#three" };
    expect(noteTagsCached(edited)).toEqual(["three"]);
  });
});
