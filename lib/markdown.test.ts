import { describe, expect, it } from "vitest";
import { renderMarkdown } from "./markdown";
import type { Note } from "./notes";
import { XSS_CORPUS } from "./xss-corpus";

const mk = (over: Partial<Note>): Note => ({ id: "a1", title: "Ideas", folder: "", content: "", created: 0, updated: 0, ...over });
const NOTES: Note[] = [mk({ id: "a1", title: "Ideas" }), mk({ id: "b2", title: "Welcome to MindCraft" })];

const FORBIDDEN = ["script", "iframe", "style", "form", "object", "base", "template", "math", "svg", "video", "audio", "embed", "link", "meta", "frame", "frameset"];

/** Reads the rendered string as a DOM, the way a browser would, and lists anything dangerous in it. */
function problems(html: string): string[] {
  const doc = new DOMParser().parseFromString(`<div id="root">${html}</div>`, "text/html");
  const root = doc.getElementById("root") as HTMLElement;
  const found: string[] = [];
  for (const el of Array.from(root.querySelectorAll("*"))) {
    const tag = el.tagName.toLowerCase();
    if (FORBIDDEN.includes(tag)) found.push(`element <${tag}>`);
    for (const attr of Array.from(el.attributes)) {
      const name = attr.name.toLowerCase();
      const value = attr.value.trim();
      if (name.startsWith("on")) found.push(`${name} on <${tag}>`);
      if (name === "style") found.push(`style attribute on <${tag}>`);
      if (name === "href" || name === "src" || name === "data") {
        const v = value.toLowerCase();
        const ok = v.startsWith("https://") || v.startsWith("http://") || v.startsWith("mailto:") || v.startsWith("blob:");
        if (!ok) found.push(`${name}="${value}" on <${tag}>`);
      }
      if (name === "class") {
        const allowed = /^(wikilink|missing|attach-img|attach-missing|language-[\w-]{1,30})$/;
        for (const c of value.split(/\s+/).filter(Boolean)) if (!allowed.test(c)) found.push(`class "${c}" on <${tag}>`);
      }
    }
    if (el.hasAttribute("data-wiki") && !(tag === "span" && el.classList.contains("wikilink"))) found.push("data-wiki outside a wikilink span");
  }
  return found;
}

describe("renderMarkdown: the XSS corpus", () => {
  it("covers at least the 24 payloads SECURITY.md promises", () => {
    expect(XSS_CORPUS.length).toBeGreaterThanOrEqual(24);
  });

  for (const { name, note } of XSS_CORPUS) {
    it(`neutralises ${name}`, () => {
      const html = renderMarkdown(note, NOTES);
      expect(html.toLowerCase()).not.toContain("<script");
      expect(problems(html)).toEqual([]);
    });
  }
});

describe("renderMarkdown: normal notes still render", () => {
  it("renders Arabic headings and paragraphs as text", () => {
    const html = renderMarkdown("# مرحبا بالعالم\n\nهذا نص عربي طويل قليلاً.", NOTES);
    expect(html).toContain("<h1>مرحبا بالعالم</h1>");
    expect(html).toContain("هذا نص عربي");
  });

  it("marks a wikilink that resolves and one that does not", () => {
    const html = renderMarkdown("see [[Ideas]] and [[Nowhere]]", NOTES);
    expect(html).toContain('class="wikilink"');
    expect(html).toContain('class="wikilink missing"');
    expect(html).toContain('data-wiki="Ideas"');
  });

  it("renders a task list as disabled checkboxes", () => {
    const html = renderMarkdown("- [x] done\n- [ ] not yet", NOTES);
    expect(html).toContain('type="checkbox"');
    expect(html).toContain("checked");
    expect(html).toContain("disabled");
  });

  it("keeps a code block and its language class", () => {
    const html = renderMarkdown("```js\nconsole.log(1)\n```", NOTES);
    expect(html).toContain('class="language-js"');
    expect(html).toContain("console.log(1)");
  });

  it("renders a table", () => {
    const html = renderMarkdown("| a | b |\n| - | - |\n| 1 | 2 |", NOTES);
    expect(html).toContain("<table>");
    expect(html).toContain("<td>1</td>");
  });

  it("shows raw HTML in a note as text instead of rendering it", () => {
    const html = renderMarkdown("<b>bold</b>", NOTES);
    expect(html).not.toContain("<b>");
    expect(html).toContain("&lt;b&gt;");
  });

  it("drops a remote image to its alt text, so no request leaves the device", () => {
    const html = renderMarkdown("![a picture](https://example.com/a.png)", NOTES);
    expect(html).not.toContain("<img");
    expect(html).toContain("a picture");
  });

  it("says a missing attachment is missing instead of rendering a broken image", () => {
    const html = renderMarkdown("![](attach:nosuchfile)", NOTES);
    expect(html).not.toContain("<img");
    expect(html).toContain("missing file");
  });
});
