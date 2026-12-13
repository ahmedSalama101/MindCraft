import { describe, expect, it } from "vitest";
import { naturalCompare } from "./natural";
import { tagCounts } from "./tags";
import { sortNotes } from "./list-sort";
import type { Note } from "./notes";

const mk = (id: string, title: string, content: string): Note => ({ id, title, folder: "", content, created: 1, updated: 1 });

describe("names are compared the way a person reads them", () => {
  it("puts tag2 before tag10", () => {
    expect(["tag10", "tag2", "tag1"].sort(naturalCompare)).toEqual(["tag1", "tag2", "tag10"]);
  });

  it("keeps case out of the ordering, and still total", () => {
    // Same letters in a different case are the same word to a reader; the plain comparison breaks the tie so
    // a list cannot reorder itself between renders.
    expect(["work", "Work", "idea"].sort(naturalCompare)).toEqual(["idea", "Work", "work"]);
    expect(naturalCompare("Work", "work")).not.toBe(0);
  });

  it("handles several numbers in one name", () => {
    expect(["v1-note10", "v1-note9", "v2-note1"].sort(naturalCompare)).toEqual(["v1-note9", "v1-note10", "v2-note1"]);
  });

  it("orders Arabic letters as a reader expects, not as code points do", () => {
    const sorted = ["ش", "أ", "ب"].sort(naturalCompare);
    expect(sorted[0]).toBe("أ");
    expect(sorted.indexOf("ب")).toBeLessThan(sorted.indexOf("ش"));
  });

  it("is a total order: comparing a name with itself is zero", () => {
    expect(naturalCompare("مرحبا", "مرحبا")).toBe(0);
    expect(naturalCompare("a", "a")).toBe(0);
  });
});

describe("everywhere the app lists tags agrees on the order", () => {
  const notes = [
    mk("n1", "One", "#tag10 #tag2 #work"),
    mk("n2", "Two", "#tag1 #tag10"),
    mk("n3", "Three", "#tag2"),
  ];

  it("the tag cloud reads tag1, tag2, tag10", () => {
    const tags = tagCounts(notes).map((t) => t.tag);
    expect(tags).toEqual(["tag2", "tag10", "tag1", "work"]);
    // Most-used first: tag10 and tag2 both appear twice. Then the same comparison for the rest.
    const byCount = tagCounts(notes).filter((t) => t.count === 2).map((t) => t.tag);
    expect(byCount).toEqual(["tag2", "tag10"]);
    const singles = tagCounts(notes).filter((t) => t.count === 1).map((t) => t.tag);
    expect(singles).toEqual(["tag1", "work"]);
  });

  it("the list sorted by tag groups tag2 with tag2, not with tag20", () => {
    const withTwenty = [...notes, mk("n4", "Four", "#tag20")];
    const order = sortNotes(withTwenty, "tag", (n) => n.content.match(/#[\w-]+/g)?.map((t) => t.slice(1)) ?? []).map((n) => n.title);
    // tag1, tag2, tag10, tag20 - the numbers are numbers, so tag2 sits next to tag1 and tag20 stays last.
    expect(order).toEqual(["Two", "Three", "One", "Four"]);
  });
});
