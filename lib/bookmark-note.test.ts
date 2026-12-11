import { describe, expect, it } from "vitest";
import { BOOKMARK_CONTENT_LIMIT, BOOKMARK_TRUNCATED, BOOKMARK_UNREAD, bookmarkBody, pageText, picturesUnsaved } from "./bookmark-note";
import { duplicateBookmark, firstLink } from "./bookmark-url";
import { BOOKMARKS_FOLDER } from "./favourites";
import type { Note } from "./notes";

const URL = "https://example.com/brew";
const note = (over: Partial<Note>): Note => ({ id: "n1", title: "Brewing", folder: BOOKMARKS_FOLDER, content: "", created: 1, updated: 1, ...over });

describe("a bookmark's body", () => {
  it("is the link on its own line, then the page", () => {
    const body = bookmarkBody(URL, { title: "How to brew coffee", content: "Grind the beans.\n\nPour the water." });
    expect(body).toBe(`${URL}\n\nGrind the beans.\n\nPour the water.`);
  });

  it("is the link alone until the page arrives, and that is already a bookmark", () => {
    const early = note({ content: URL });
    expect(firstLink(early.content)).toBe(URL);
    expect(duplicateBookmark(URL, [early])).toBe(early);
  });

  it("keeps the link first, so the row and the duplicate check still read it back", () => {
    const body = bookmarkBody(URL, { title: "How to brew coffee", content: "See [the grinder](https://other.example/grinder)." });
    expect(firstLink(body)).toBe(URL);
    const saved = note({ content: body });
    expect(duplicateBookmark("http://www.example.com/brew/", [saved])).toBe(saved);
  });

  it("keeps a link that ends in a bracket whole", () => {
    const url = "https://en.wikipedia.org/wiki/Coffee_(drink)";
    expect(firstLink(bookmarkBody(url, { title: null, content: "Beans." }))).toBe(url);
  });

  it("says how many pictures were not kept, above the page", () => {
    const body = bookmarkBody(URL, { title: "Brewing", content: "Text." }, { unsavedPictures: 2 });
    expect(body).toBe(`${URL}\n\n${picturesUnsaved(2)}\n\nText.`);
    // One picture is one picture, not "1 pictures".
    expect(picturesUnsaved(1)).toContain("1 picture on this page");
    expect(picturesUnsaved(1)).toContain("see it");
  });

  it("says nothing about pictures when every one of them was kept", () => {
    expect(bookmarkBody(URL, { title: "Brewing", content: "Text." }, { unsavedPictures: 0 })).toBe(`${URL}\n\nText.`);
  });

  it("says so when the page could not be read, and is still a bookmark", () => {
    const body = bookmarkBody(URL, null);
    expect(body).toBe(`${URL}\n\n${BOOKMARK_UNREAD}`);
    expect(firstLink(body)).toBe(URL);
    expect(duplicateBookmark(URL, [note({ content: body })])).toBeDefined();
  });

  it("says the same when the service answered without text", () => {
    expect(bookmarkBody(URL, { title: "A name", content: null })).toBe(`${URL}\n\n${BOOKMARK_UNREAD}`);
    expect(bookmarkBody(URL, { title: null, content: "  " })).toBe(`${URL}\n\n${BOOKMARK_UNREAD}`);
  });

  it("keeps Arabic exactly as the page had it, after a link that is still the first line", () => {
    const arabic = "**ٱلْخَطُّ ٱلْعَرَبِيّ** هو فنُّ الكتابة.\n\n> «العلمُ نورٌ»\n\n١٢٣٤٥";
    const body = bookmarkBody(URL, { title: "خط عربي", content: arabic });
    expect(body).toBe(`${URL}\n\n${arabic}`);
    expect(body.slice(body.indexOf("\n\n") + 2)).toBe(arabic);
    expect(firstLink(body)).toBe(URL);
  });
});

describe("the page's text inside the note", () => {
  it("drops pictures, which the reader never loads", () => {
    expect(pageText("[![Image 1](https://img.example/a.png)](https://example.com/a)\n\nThe beans.", "Brewing")).toBe("The beans.");
    expect(pageText("Text.\n\n![Image 2](https://img.example/b.png)\n\nMore.", null)).toBe("Text.\n\nMore.");
  });

  it("keeps a picture whose bytes the clip stored on the device", () => {
    // What a clip keeps is `![alt](attach:<id>)`, drawn from the local store with no network at all, so it
    // must survive the pass that removes remote pictures.
    expect(pageText("Text.\n\n![the grinder](attach:abc123)\n\nMore.", null)).toBe("Text.\n\n![the grinder](attach:abc123)\n\nMore.");
  });

  it("keeps a video's link, because a note cannot hold a video and the link still plays", () => {
    expect(pageText("Watch:\n\n[The talk](https://videos.example.com/talk.mp4)", null)).toBe("Watch:\n\n[The talk](https://videos.example.com/talk.mp4)");
  });

  it("keeps a citation's number and drops the link the renderer cannot read", () => {
    const page = "والمصاحف.[[1]](https://ar.wikipedia.org/wiki/%D8%AE%D8%B7_%D8%B9%D8%B1%D8%A8%D9%8A#cite_note-1) تعددت الآراء.";
    expect(pageText(page, null)).toBe("والمصاحف.[1] تعددت الآراء.");
  });

  it("does not repeat the note's own name as a heading", () => {
    expect(pageText("# Coffee preparation\n\nGrind the beans.", "Coffee preparation")).toBe("Grind the beans.");
    // A first heading that names something else is the page's text and stays.
    expect(pageText("# Grinding\n\nGrind the beans.", "Coffee preparation")).toBe("# Grinding\n\nGrind the beans.");
  });

  it("caps a long page at a paragraph break and says where the rest is", () => {
    const paragraphs = Array.from({ length: 300 }, (_, i) => `${i} ${"words ".repeat(60)}`);
    const long = paragraphs.join("\n\n");
    const text = pageText(long, null);
    expect(long.length).toBeGreaterThan(BOOKMARK_CONTENT_LIMIT);
    expect(text.length).toBeLessThanOrEqual(BOOKMARK_CONTENT_LIMIT + BOOKMARK_TRUNCATED.length + 2);
    expect(text.endsWith(BOOKMARK_TRUNCATED)).toBe(true);
    // The cut lands between paragraphs, so what is kept ends where a paragraph ends.
    const kept = text.slice(0, -(BOOKMARK_TRUNCATED.length + 2));
    expect(paragraphs.some((p) => kept.endsWith(p.trimEnd()))).toBe(true);
  });

  it("does not split an emoji down the middle when it cuts", () => {
    // One long paragraph of pairs, so the cut falls inside a pair rather than on a paragraph break.
    const long = "😀".repeat(BOOKMARK_CONTENT_LIMIT / 2 + 100);
    const text = pageText(long, null);
    expect(text).not.toContain("\uFFFD");
    const kept = text.slice(0, -(BOOKMARK_TRUNCATED.length + 2));
    expect(kept.length % 2).toBe(0);
  });

  it("does not leave a code fence open at the cut", () => {
    const long = `${"Text before.\n\n```js\n"}${"const a = 1;\n".repeat(6000)}\n\`\`\`\n\nAfter.`;
    const text = pageText(long, null);
    const kept = text.slice(0, -(BOOKMARK_TRUNCATED.length + 2));
    expect((kept.match(/^```/gm) ?? []).length % 2).toBe(0);
  });

  it("leaves an ordinary page untouched", () => {
    expect(pageText("The beans.\n\nPour.", null)).toBe("The beans.\n\nPour.");
  });
});
