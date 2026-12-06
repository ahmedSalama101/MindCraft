import { describe, expect, it } from "vitest";
import type { Note } from "./notes";
import { BOOKMARKS_FOLDER, bookmarkKey, bookmarkNameFrom, duplicateBookmark, firstLink, normalizeBookmarkUrl, trimTrailing, usableTitle } from "./bookmark-url";

const note = (over: Partial<Note> = {}): Note => ({
  id: "note0001", title: "Alpha", folder: "", content: "", created: 1, updated: 1, ...over,
});
const bookmark = (url: string, over: Partial<Note> = {}) => note({ folder: BOOKMARKS_FOLDER, content: url, ...over });

describe("one link out of what was pasted", () => {
  it("takes a full link as it is", () => {
    const out = normalizeBookmarkUrl("https://example.com/page");
    expect(out).toEqual({ status: "ok", url: "https://example.com/page", name: "example.com · page" });
  });

  it("puts https:// in front of a bare host", () => {
    // What a browser's address bar hands over when the scheme was left out.
    const out = normalizeBookmarkUrl("example.com");
    expect(out.status).toBe("ok");
    if (out.status === "ok") expect(out.url).toBe("https://example.com/");
  });

  it("keeps http when the person wrote http", () => {
    const out = normalizeBookmarkUrl("http://example.com/a");
    expect(out.status === "ok" && out.url).toBe("http://example.com/a");
  });

  it("takes the first of several links", () => {
    const out = normalizeBookmarkUrl("see https://first.example/a and https://second.example/b");
    expect(out.status === "ok" && out.url).toBe("https://first.example/a");
  });

  it("takes the sentence's punctuation off the end of the link", () => {
    expect(trimTrailing("https://example.com/a.")).toBe("https://example.com/a");
    expect(trimTrailing("https://example.com/a,")).toBe("https://example.com/a");
    expect(trimTrailing("https://example.com/a?b=1")).toBe("https://example.com/a?b=1");
  });

  it("keeps a bracket the link opened itself, and drops one the sentence opened", () => {
    // A Wikipedia title can end in a paren: truncating it makes a bookmark that 404s.
    expect(trimTrailing("https://en.wikipedia.org/wiki/Foo_(bar)")).toBe("https://en.wikipedia.org/wiki/Foo_(bar)");
    expect(trimTrailing("https://example.com/a)")).toBe("https://example.com/a");
    const out = normalizeBookmarkUrl("(https://en.wikipedia.org/wiki/Foo_(bar))");
    expect(out.status === "ok" && out.url).toBe("https://en.wikipedia.org/wiki/Foo_(bar)");
  });

  it("refuses an empty field, a sentence with no link in it, and a scheme that is not the web", () => {
    expect(normalizeBookmarkUrl("")).toMatchObject({ status: "refused" });
    expect(normalizeBookmarkUrl("   ")).toMatchObject({ status: "refused" });
    expect(normalizeBookmarkUrl("the page about coffee")).toMatchObject({ status: "refused" });
    expect(normalizeBookmarkUrl("mailto:someone@example.com")).toMatchObject({ status: "refused" });
  });

  it("keeps the name that was typed, and derives one when nothing was", () => {
    expect(normalizeBookmarkUrl("https://example.com/a", "  My name  ")).toMatchObject({ name: "My name" });
    expect(normalizeBookmarkUrl("https://example.com/a", "   ")).toMatchObject({ name: "example.com · a" });
  });
});

describe("the name an unnamed bookmark gets", () => {
  it("is the site and the last part of the address, without www.", () => {
    expect(bookmarkNameFrom("https://www.example.com/blog/hello-world")).toBe("example.com · hello world");
  });

  it("is the site alone when the address has no path", () => {
    expect(bookmarkNameFrom("https://example.com/")).toBe("example.com");
    expect(bookmarkNameFrom("https://example.com")).toBe("example.com");
  });

  it("gives back what it was handed when it is not a link at all", () => {
    expect(bookmarkNameFrom("nonsense")).toBe("nonsense");
  });
});

describe("the same link twice", () => {
  it("ignores case, www., the scheme and a trailing slash", () => {
    expect(bookmarkKey("https://www.Example.com/a/")).toBe(bookmarkKey("http://example.com/a"));
    expect(bookmarkKey("https://example.com/")).toBe(bookmarkKey("https://example.com"));
  });

  it("keeps the query, because ?page=2 is a different page", () => {
    expect(bookmarkKey("https://example.com/a?page=2")).not.toBe(bookmarkKey("https://example.com/a?page=1"));
    expect(bookmarkKey("https://example.com/a?page=2")).not.toBe(bookmarkKey("https://example.com/a"));
  });

  it("finds the bookmark that already holds the link", () => {
    const existing = bookmark("https://www.example.com/a/", { id: "note000b", title: "Existing" });
    expect(duplicateBookmark("https://example.com/a", [note(), existing])?.id).toBe("note000b");
  });

  it("does not count a bookmark in the Trash, or a note that is not one", () => {
    // A link in the Trash is not in the list, so refusing it would be a dead end.
    const trashed = bookmark("https://example.com/a", { deletedAt: 900 });
    expect(duplicateBookmark("https://example.com/a", [trashed])).toBeUndefined();
    const plain = note({ content: "https://example.com/a" });
    expect(duplicateBookmark("https://example.com/a", [plain])).toBeUndefined();
  });

  it("does not count a bookmark that holds a different link", () => {
    expect(duplicateBookmark("https://example.com/a", [bookmark("https://example.com/b")])).toBeUndefined();
  });
});

describe("the link in a note's body", () => {
  it("is the first one, without the punctuation after it", () => {
    expect(firstLink("see https://example.com/a).")).toBe("https://example.com/a");
    expect(firstLink("nothing here")).toBeNull();
  });
});

describe("a page title worth using", () => {
  it("is trimmed and its whitespace collapsed", () => {
    expect(usableTitle("  Hello   World \n")).toBe("Hello World");
  });

  it("is refused when the page handed back a placeholder instead of a name", () => {
    expect(usableTitle("Not Found")).toBeNull();
    expect(usableTitle("404")).toBeNull();
    expect(usableTitle("Just a moment...")).toBeNull();
    expect(usableTitle("")).toBeNull();
    expect(usableTitle(null)).toBeNull();
    expect(usableTitle(undefined)).toBeNull();
  });

  it("is capped at 120 characters", () => {
    expect(usableTitle("x".repeat(300))).toHaveLength(120);
  });
});
