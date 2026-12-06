import { describe, expect, it } from "vitest";
import { ALLOWED_CLASSES, MATH_CLASS, MAX_BRACKETS_PER_PARSE, lexBlocks, renderChunks, renderMarkdown, safeMathStyle, MAX_MATH_CANDIDATES } from "./markdown";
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
      if (name === "style") {
        // A formula is the one place an inline style is allowed, and only with the properties and values
        // KaTeX actually uses. Everywhere else a style attribute is a finding.
        if (!el.closest(".math")) found.push(`style attribute on <${tag}>`);
        else if (safeMathStyle(value) === null) found.push(`style "${value}" on <${tag}>`);
      }
      if (name === "href" || name === "src" || name === "data") {
        const v = value.toLowerCase();
        const ok = v.startsWith("https://") || v.startsWith("http://") || v.startsWith("mailto:") || v.startsWith("blob:");
        if (!ok) found.push(`${name}="${value}" on <${tag}>`);
      }
      if (name === "class") {
        for (const c of value.split(/\s+/).filter(Boolean)) {
          const ok = ALLOWED_CLASSES.includes(c) || /^language-[\w-]{1,30}$/.test(c) || (el.closest(".math") !== null && MATH_CLASS.test(c));
          if (!ok) found.push(`class "${c}" on <${tag}>`);
        }
      }
      if (name.startsWith("aria-")) {
        const ok = (name === "aria-label" && el.classList.contains("math")) || (name === "aria-hidden" && el.closest(".math") !== null);
        if (!ok) found.push(`${name} on <${tag}>`);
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
    // The block leaves the renderer as escaped text, waiting to be coloured after paint.
    expect(html).toContain('data-hl="pending"');
    expect(html).toContain("console.log(1)");
    expect(html).not.toContain("tok-");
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

describe("a note longer than the old slice", () => {
  it("renders the whole note, including a link in the part that used to be dropped", () => {
    const body = "filler paragraph with words in it.\n\n".repeat(20_000); // about 760,000 characters
    const note = body + "the end points at [[Ideas]]\n";
    expect(note.length).toBeGreaterThan(500_000);
    const html = renderMarkdown(note, NOTES);
    expect(html).toContain("the end points at");
    expect(html).toContain('data-wiki="Ideas"');
  });
});

describe("a note that is slow or hostile to parse", () => {
  it("gives a note past the math candidate limit no math at all, and one under it its formulas", () => {
    // The guard: counting dollars once and refusing math for the whole note is cheaper and more
    // predictable than letting a note full of them pay for a scan at every one.
    const under = "$".repeat(1_000) + "\n\n$x^2$\n";
    expect(renderMarkdown(under, NOTES)).toContain("data-tex");
    const over = "$".repeat(MAX_MATH_CANDIDATES + 1) + "\n\n$x^2$\n";
    const html = renderMarkdown(over, NOTES);
    expect(html).not.toContain("data-tex");
    expect((html.match(/\$/g) ?? []).length).toBe(MAX_MATH_CANDIDATES + 1 + 2);
  });

  it("renders an inline formula far past any real length, not text", () => {
    // The inline expression is bounded, and the bound is set well past a formula anyone writes: 2,000
    // characters of formula is absurd and still has to render, so nothing quietly turns into plain text.
    const formula = "$" + "x+".repeat(1_000) + "y$";
    const html = renderMarkdown(formula, NOTES);
    expect(html).toContain("data-tex");
  });

  it("renders a note of unmatched dollars without rescanning the rest of it each time", () => {
    // Every "$" is its own inline token, so a start hook that rescans the remainder is quadratic: this
    // note took the better part of a minute before the scan was made to skip candidates it cannot use.
    const note = "$".repeat(200_000);
    const started = Date.now();
    const html = renderMarkdown(note, NOTES);
    const elapsed = Date.now() - started;
    expect(elapsed).toBeLessThan(2_000);
    expect(html).not.toContain('class="math');
    expect((html.match(/\$/g) ?? []).length).toBe(200_000);
  });

  it("splits a long note into chunks that hold every character in order", () => {
    const content = ("paragraph text here.\n\n").repeat(20_000);
    const chunks = renderChunks(content);
    expect(chunks.join("")).toBe(content);
    expect(chunks.length).toBeGreaterThan(1);
  });

  it("never hands one parse more brackets than the budget", () => {
    const content = "[".repeat(100_000);
    const chunks = renderChunks(content);
    for (const c of chunks) expect((c.match(/\[/g) ?? []).length).toBeLessThanOrEqual(MAX_BRACKETS_PER_PARSE);
    expect(chunks.join("")).toBe(content);
  });

  it("renders the first chunk of a 100,000 bracket note in bounded time, and cuts nothing", () => {
    const content = "[".repeat(100_000);
    const chunks = renderChunks(content);
    const started = Date.now();
    renderMarkdown(chunks[0], NOTES);
    expect(Date.now() - started).toBeLessThan(2_000);
    expect(chunks.join("")).toBe(content);
  });

  it("keeps a small note in one chunk", () => {
    expect(renderChunks("a short note")).toEqual(["a short note"]);
    expect(renderChunks("")).toEqual([""]);
  });
});

describe("lexBlocks on a note with a table, the shape that used to throw", () => {
  // A table cell carries `header: true`, and the inline stripper used to read that boolean as a header
  // row and call .map on it, so any note with a top-level table died with
  // "rest.header.map is not a function". Nothing on main called lexBlocks yet, which is why it shipped.
  const TABLE = "| a | b |\n| - | - |\n| 1 | 2 |\n\nbelow";

  it("does not throw", () => {
    expect(() => lexBlocks(TABLE)).not.toThrow();
  });

  it("returns the table token, with its header and rows as arrays of cells", () => {
    const tokens = lexBlocks(TABLE) as unknown as { type?: string; header?: unknown; rows?: unknown[][] }[];
    expect(tokens.map((t) => t.type)).toEqual(["table", "paragraph"]);
    expect(Array.isArray(tokens[0].header)).toBe(true);
    expect(Array.isArray(tokens[0].rows)).toBe(true);
    expect(tokens[0].rows).toHaveLength(1);
    expect(tokens[0].rows?.[0]).toHaveLength(2);
  });

  it("keeps block structure and leaves no inline token arrays anywhere in the tree", () => {
    expect(JSON.stringify(lexBlocks(TABLE))).not.toContain('"tokens"');
  });
});
