import { describe, expect, it } from "vitest";
import { ANCHOR_ID, BLOCK_NAME, blockId, headingIdFactory, headingSlug, scrollToBlock, scrollToHeading } from "./anchors";

describe("headingSlug", () => {
  it("folds case, spacing and punctuation so a link and a heading agree", () => {
    expect(headingSlug("My Heading")).toBe("my-heading");
    expect(headingSlug("  my   heading  ")).toBe("my-heading");
    expect(headingSlug("What's next?")).toBe("whats-next");
    expect(headingSlug("A/B test")).toBe("ab-test");
  });

  it("keeps letters in another script instead of emptying the id", () => {
    expect(headingSlug("مرحبا بالعالم")).toBe("مرحبا-بالعالم");
  });

  it("never returns an empty id", () => {
    expect(headingSlug("!!!")).toBe("section");
    expect(headingSlug("")).toBe("section");
  });
});

describe("heading ids", () => {
  it("numbers a repeated heading instead of repeating the id", () => {
    const next = headingIdFactory();
    expect(next("Notes")).toBe("h-notes");
    expect(next("Notes")).toBe("h-notes-2");
    expect(next("Other")).toBe("h-other");
  });

  it("produces ids the sanitiser keeps", () => {
    const next = headingIdFactory();
    for (const text of ["Notes", "مرحبا", "A/B test", "!!!", "x".repeat(200)]) {
      expect(ANCHOR_ID.test(next(text)), text).toBe(true);
    }
    expect(ANCHOR_ID.test(blockId("abc"))).toBe(true);
  });
});

describe("block names", () => {
  it("accepts a word, a number, a hyphen and another script", () => {
    for (const name of ["abc", "a-b_c", "123", "مرحبا"]) expect(BLOCK_NAME.test(name), name).toBe(true);
  });

  it("refuses anything that would break the id or the attribute", () => {
    for (const name of ["a b", 'a"b', "a<b", "", "x".repeat(65)]) expect(BLOCK_NAME.test(name), name).toBe(false);
  });
});

describe("scrolling to an anchor", () => {
  const root = () => {
    const div = document.createElement("div");
    div.innerHTML = '<h2 id="h-notes">Notes</h2><span id="block-abc"></span>';
    return div;
  };

  it("finds the heading a `[[Note#Heading]]` link names", () => {
    const el = root().querySelector("#h-notes") as HTMLElement;
    let scrolled = false;
    el.scrollIntoView = () => { scrolled = true; };
    expect(scrollToHeading(root(), "Notes")).toBe(true);
    expect(scrollToHeading(root(), "Nothing here")).toBe(false);
    expect(scrolled).toBe(false); // a fresh root: the stub lives on the other document's element
  });

  it("scrolls the element it found", () => {
    const div = root();
    const el = div.querySelector("#h-notes") as HTMLElement;
    let scrolled = false;
    el.scrollIntoView = () => { scrolled = true; };
    expect(scrollToHeading(div, "notes")).toBe(true);
    expect(scrolled).toBe(true);
  });

  it("finds a block anchor", () => {
    const div = root();
    const el = div.querySelector("#block-abc") as HTMLElement;
    let scrolled = false;
    el.scrollIntoView = () => { scrolled = true; };
    expect(scrollToBlock(div, "abc")).toBe(true);
    expect(scrolled).toBe(true);
    expect(scrollToBlock(div, "nope")).toBe(false);
  });
});
