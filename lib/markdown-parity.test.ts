import { describe, expect, it } from "vitest";
import { ANCHOR_ID, headingSlug } from "./anchors";
import { ALLOWED_CLASSES, CALLOUT_CLASS, lexBlocks, renderMarkdown } from "./markdown";
import type { Note } from "./notes";

const NOTES: Note[] = [
  { id: "a1", title: "Ideas", folder: "", content: "", created: 0, updated: 0 },
  { id: "b2", title: "Target", folder: "", content: "## Notes\n\n## Notes\n", created: 0, updated: 0 },
];

const parse = (html: string) => new DOMParser().parseFromString(`<div id="root">${html}</div>`, "text/html").getElementById("root") as HTMLElement;

describe("the sanitiser keeps the attributes the renderer emits", () => {
  it("keeps table alignment, which is what `align` is for", () => {
    const root = parse(renderMarkdown("| a | b | c |\n| :-- | :-: | --: |\n| 1 | 2 | 3 |\n", NOTES));
    expect(Array.from(root.querySelectorAll("th")).map((th) => th.getAttribute("align"))).toEqual(["left", "center", "right"]);
    expect(Array.from(root.querySelectorAll("td")).map((td) => td.getAttribute("align"))).toEqual(["left", "center", "right"]);
  });

  it("keeps the number an ordered list starts at", () => {
    const html = renderMarkdown("3. three\n4. four\n", NOTES);
    expect(html).toContain('<ol start="3">');
    expect(parse(html).querySelector("ol")?.getAttribute("start")).toBe("3");
  });

  it("keeps tabindex on a wiki link, so it can be reached from the keyboard", () => {
    expect(parse(renderMarkdown("[[Ideas]]", NOTES)).querySelector(".wikilink")?.getAttribute("tabindex")).toBe("0");
  });

  it("keeps `open` on a callout that starts expanded", () => {
    const root = parse(renderMarkdown("> [!note]+ Open\n> x\n", NOTES));
    expect(root.querySelector("details")?.hasAttribute("open")).toBe(true);
  });

  it("still refuses a URL attribute that is not a URL", () => {
    const root = parse(renderMarkdown("[click](javascript:alert(1))\n\n<a href=\"javascript:alert(1)\">x</a>\n", NOTES));
    // The markdown link loses its href; the raw anchor is escaped to text and never becomes an element.
    expect(root.querySelector("a[href]")).toBeNull();
    for (const el of Array.from(root.querySelectorAll("*"))) {
      for (const attr of Array.from(el.attributes)) expect(attr.value.toLowerCase()).not.toContain("javascript:");
    }
  });

  it("allows a jump inside the note, which cannot leave the page", () => {
    const root = parse(renderMarkdown("x[^1]\n\n[^1]: note\n", NOTES));
    expect(root.querySelector("sup.footnote-ref a")?.getAttribute("href")).toMatch(/^#fn-/);
  });
});

describe("heading ids and links to a heading", () => {
  it("gives a heading the id a link lands on", () => {
    const root = parse(renderMarkdown("## My Heading\n", NOTES));
    const h = root.querySelector("h2")!;
    expect(h.id).toBe(`h-${headingSlug("My Heading")}`);
    expect(ANCHOR_ID.test(h.id)).toBe(true);
  });

  it("numbers a repeated heading instead of repeating the id", () => {
    const ids = Array.from(parse(renderMarkdown("## Notes\n\n## Notes\n", NOTES)).querySelectorAll("h2")).map((h) => h.id);
    expect(ids).toEqual(["h-notes", "h-notes-2"]);
  });

  it("carries the heading beside the target, so the click handler can scroll to it", () => {
    const root = parse(renderMarkdown("[[Target#Notes]]", NOTES));
    const link = root.querySelector(".wikilink")!;
    expect(link.getAttribute("data-wiki")).toBe("Target");
    expect(link.getAttribute("data-wiki-heading")).toBe("Notes");
  });

  it("carries no heading attribute on a link without one", () => {
    expect(parse(renderMarkdown("[[Target]]", NOTES)).querySelector(".wikilink")?.hasAttribute("data-wiki-heading")).toBe(false);
  });

  it("keeps an id only where this renderer puts one", () => {
    // Raw HTML is escaped to text, so the only ids that can reach the reader are the ones the renderer
    // wrote, and the heading's own id is the only element in the document that has one.
    const root = parse(renderMarkdown('<h2 id="app">fake</h2>\n\n## Real\n', NOTES));
    expect(root.querySelector('[id="app"]')).toBeNull();
    expect(Array.from(root.querySelectorAll("[id]")).map((el) => el.id)).toEqual(["h-real"]);
  });
});

describe("==highlight==", () => {
  it("draws a highlight", () => {
    expect(parse(renderMarkdown("a ==marked== b", NOTES)).querySelector("mark")?.textContent).toBe("marked");
  });

  it("leaves a comparison alone", () => {
    const html = renderMarkdown("a == b and c == d", NOTES);
    expect(html).not.toContain("<mark>");
    expect(html).toContain("a == b");
  });

  it("leaves `==` in a code span alone", () => {
    const html = renderMarkdown("`a == b`", NOTES);
    expect(html).not.toContain("<mark>");
  });

  it("lets the highlighted text carry its own markdown", () => {
    expect(parse(renderMarkdown("==**loud**==", NOTES)).querySelector("mark strong")?.textContent).toBe("loud");
  });
});

describe("block references", () => {
  it("puts an anchor where the marker is", () => {
    const root = parse(renderMarkdown("A line ^abc\n", NOTES));
    expect(root.querySelector(".block-anchor")?.id).toBe("block-abc");
    expect(root.textContent).not.toContain("^abc");
  });

  it("links to it", () => {
    const root = parse(renderMarkdown("See ((abc)).\n", NOTES));
    const a = root.querySelector("a.block-ref")!;
    expect(a.getAttribute("href")).toBe("#block-abc");
    expect(a.textContent).toBe("abc");
  });

  it("leaves a superscript alone", () => {
    const html = renderMarkdown("2^10 is a power", NOTES);
    expect(html).not.toContain("block-anchor");
    expect(html).toContain("2^10");
  });

  it("only reads a marker that ends its line", () => {
    expect(renderMarkdown("text ^abc more text\n", NOTES)).not.toContain("block-anchor");
  });

  it("refuses a name that would break the id or the attribute", () => {
    const html = renderMarkdown("((a b))\n", NOTES);
    expect(html).not.toContain("block-ref");
  });
});

describe("the class list and the callout pattern", () => {
  it("keeps every class the new blocks carry", () => {
    const html = renderMarkdown("---\nk: v\n---\n\n> [!note] T\n> x[^1]\n>\n> [^1]: n\n", NOTES);
    const classes = new Set<string>();
    for (const el of Array.from(parse(html).querySelectorAll("*"))) {
      for (const c of (el.getAttribute("class") ?? "").split(/\s+/).filter(Boolean)) classes.add(c);
    }
    for (const c of classes) {
      const ok = ALLOWED_CLASSES.includes(c) || CALLOUT_CLASS.test(c) || /^language-/.test(c);
      expect(ok, c).toBe(true);
    }
  });

  it("allows a callout type by shape and nothing else by that shape", () => {
    expect(CALLOUT_CLASS.test("callout-note")).toBe(true);
    expect(CALLOUT_CLASS.test("callout-some-new-type")).toBe(true);
    expect(CALLOUT_CLASS.test("callout-")).toBe(false);
    expect(CALLOUT_CLASS.test("callout-Note")).toBe(false);
    expect(CALLOUT_CLASS.test("notcallout-note")).toBe(false);
  });
});

describe("lexBlocks: the live preview sees the same blocks", () => {
  it("returns a callout as its own block, with its type and title", () => {
    // `lexBlocks` strips inline tokens all the way down, which is its contract: a preview keys on blocks,
    // not on runs of text. The callout's own body is block tokens, so it is reported as the block it is
    // and the header travels with it.
    const blocks = lexBlocks("> [!note] T\n> - one\n") as unknown as { type: string; header: { kind: string; title: string } }[];
    expect(blocks.map((b) => b.type)).toEqual(["callout"]);
    expect(blocks[0].header).toMatchObject({ kind: "note", title: "T" });
  });

  it("returns a footnote definition as its own block", () => {
    expect(lexBlocks("x\n\n[^1]: note\n").map((b) => b.type)).toEqual(["paragraph", "space", "footnoteDef"]);
  });
});

describe("syntax that does not parse stays text, not broken markup", () => {
  // An incomplete or wrong marker is the characters a person typed, and it has to survive as those
  // characters. Each case is asserted as the text of the rendered note and as the absence of the element
  // the complete form would have produced, so a half-recognised marker cannot leave an element behind.
  const text = (html: string) => (parse(html).textContent ?? "").trim();

  it("leaves an unclosed highlight as the characters typed", () => {
    const html = renderMarkdown("a ==unclosed b", NOTES);
    expect(html).not.toContain("<mark");
    expect(text(html)).toBe("a ==unclosed b");
  });

  it("leaves a run of equals alone", () => {
    const html = renderMarkdown("a ==== b", NOTES);
    expect(html).not.toContain("<mark");
    expect(text(html)).toBe("a ==== b");
  });

  it("does not open a highlight across a line break", () => {
    const html = renderMarkdown("a ==x\ny== b", NOTES);
    expect(html).not.toContain("<mark");
    expect(text(html)).toContain("==x");
    expect(text(html)).toContain("y==");
  });

  it("leaves an empty footnote reference as text", () => {
    const html = renderMarkdown("claim[^] here", NOTES);
    expect(html).not.toContain("footnote");
    expect(text(html)).toBe("claim[^] here");
  });

  it("leaves an unclosed embed as text", () => {
    const html = renderMarkdown("text ![[abc", NOTES);
    expect(html).not.toContain("embed");
    expect(text(html)).toBe("text ![[abc");
  });

  it("leaves an embed with no name as text", () => {
    const html = renderMarkdown("a ![[]] b", NOTES);
    expect(html).not.toContain("embed");
    expect(text(html)).toBe("a ![[]] b");
  });

  it("draws a blockquote rather than a callout when the header is not one", () => {
    for (const source of ["> [!] x", "> [note] x", "> [not a type] x"]) {
      const html = renderMarkdown(source, NOTES);
      expect(html, source).not.toContain("callout");
      expect(html, source).toContain("<blockquote>");
      expect(text(html), source).toContain("[");
    }
  });

  it("leaves every one of the four markers alone inside a code span", () => {
    const html = renderMarkdown("`==x==` `[^1]` `![[Ideas]]`", NOTES);
    expect(html).not.toContain("<mark");
    expect(html).not.toContain("footnote");
    expect(html).not.toContain("embed");
    expect(text(html)).toContain("==x==");
  });
});
