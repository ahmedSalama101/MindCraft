import { describe, expect, it } from "vitest";
import { sliceSection } from "./embed";
import { ALLOWED_CLASSES, CALLOUT_CLASS, MATH_CLASS, MAX_BRACKETS_PER_PARSE, lexBlocks, renderChunks, renderMarkdown, safeMathStyle, MAX_MATH_CANDIDATES } from "./markdown";
import type { Note } from "./notes";
import { XSS_CORPUS } from "./xss-corpus";

const mk = (over: Partial<Note>): Note => ({ id: "a1", title: "Ideas", folder: "", content: "", created: 0, updated: 0, ...over });
const NOTES: Note[] = [
  mk({ id: "a1", title: "Ideas" }),
  mk({ id: "b2", title: "Welcome to MindCraft" }),
  // The two notes the embed-shaped corpus entries point at: one whose body carries payloads, and one
  // that embeds itself.
  mk({ id: "x1", title: "Hostile", content: '[click me](javascript:alert(1))\n\n<img src=x onerror=alert(1)>\n\n[[Ideas]]\n' }),
  mk({ id: "x2", title: "Loop", content: "![[Loop]]\n" }),
];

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
        // A fragment is a jump inside the rendered note (a footnote, a block reference) and cannot leave it.
        const ok = v.startsWith("https://") || v.startsWith("http://") || v.startsWith("mailto:") || v.startsWith("blob:") || v.startsWith("#");
        if (!ok) found.push(`${name}="${value}" on <${tag}>`);
      }
      if (name === "class") {
        for (const c of value.split(/\s+/).filter(Boolean)) {
          const ok = ALLOWED_CLASSES.includes(c) || CALLOUT_CLASS.test(c) || /^language-[\w-]{1,30}$/.test(c) || (el.closest(".math") !== null && MATH_CLASS.test(c));
          if (!ok) found.push(`class "${c}" on <${tag}>`);
        }
      }
      if (name.startsWith("aria-")) {
        // An aria-label is the one place a note's own words are repeated as a name: the formula wrapper, a
        // footnote's reference and back link, and the properties block. Nowhere else carries one.
        const named = el.closest(".math, .footnotes, .footnote-ref, .footnote-back, .properties") !== null;
        const ok = (name === "aria-label" && named) || (name === "aria-hidden" && el.closest(".math") !== null);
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
    // The heading carries the id a `[[Note#Heading]]` link lands on (ADR-0026); the text is unchanged.
    expect(html).toContain('<h1 id="h-مرحبا-بالعالم">مرحبا بالعالم</h1>');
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

describe("transclusion: ![[Target]]", () => {
  const target = mk({
    id: "t1",
    title: "Target",
    content: "# Target\n\nbody of the target\n\n## One\n\none body\n\n### Sub\n\nsub body\n\n## Two\n\ntwo body\n",
  });
  const big = mk({ id: "big", title: "Big", content: "y".repeat(250_000) });
  const EMBEDS: Note[] = [...NOTES, target, big];

  it("shows the target's body under a caption that names it, between the parent's own text", () => {
    const html = renderMarkdown("before\n\n![[Target]]\n\nafter", EMBEDS);
    expect(html).toContain('class="embed"');
    expect(html).toContain('data-wiki="Target"');
    expect(html).toContain("body of the target");
    expect(html).toContain("before");
    expect(html).toContain("after");
  });

  it("leaves the parent note's bytes alone", () => {
    const content = "![[Target]]\n";
    const note = mk({ id: "p", title: "Parent", content });
    renderMarkdown(note.content, [...EMBEDS, note]);
    expect(note.content).toBe(content);
  });

  it("slices a heading from the heading line to the next heading of the same or a higher level", () => {
    expect(sliceSection(target.content, "one")).toBe("## One\n\none body\n\n### Sub\n\nsub body\n\n");
    const html = renderMarkdown("![[Target#One]]", EMBEDS);
    expect(html).toContain("one body");
    expect(html).toContain("sub body");
    expect(html).toContain(">One<");
    expect(html).not.toContain("two body");
    expect(html).not.toContain("body of the target");
  });

  it("finds the heading whatever its case", () => {
    expect(renderMarkdown("![[Target#one]]", EMBEDS)).toContain("one body");
  });

  it("names a heading that is not there instead of showing the whole note", () => {
    const html = renderMarkdown("![[Target#Nope]]", EMBEDS);
    expect(html).toContain("Nope");
    expect(html).toContain("Target");
    expect(html).not.toContain("body of the target");
  });

  it("says a missing target is not written yet, and offers to create it", () => {
    const html = renderMarkdown("![[Nowhere]]", EMBEDS);
    expect(html).toContain("not written yet");
    expect(html).toContain('data-wiki="Nowhere"');
    expect(html).toContain("Create");
  });

  it("refuses a cycle with a visible line, renders the other note once, and terminates", () => {
    const a = mk({ id: "a", title: "A", content: "A body here\n\n![[B]]\n" });
    const b = mk({ id: "b", title: "B", content: "B body here\n\n![[A]]\n" });
    const html = renderMarkdown(a.content, [a, b]);
    expect(html).toContain("B body here");
    expect((html.match(/A body here/g) ?? []).length).toBe(1);
    expect(html).toContain("Circular embed: A → B → A");
  });

  it("refuses a note that embeds itself", () => {
    const c = mk({ id: "c", title: "C", content: "C body\n\n![[C]]\n" });
    const html = renderMarkdown(c.content, [c]);
    expect((html.match(/C body/g) ?? []).length).toBe(1);
    expect(html).toContain("Circular embed: C → C");
  });

  it("caps depth at two and shows the deeper embed as a link that was not expanded", () => {
    const a = mk({ id: "a", title: "A", content: "body of A\n\n![[B]]\n" });
    const b = mk({ id: "b", title: "B", content: "body of B\n\n![[C]]\n" });
    const c = mk({ id: "c", title: "C", content: "body of C\n\n![[D]]\n" });
    const d = mk({ id: "d", title: "D", content: "body of D\n" });
    const html = renderMarkdown(a.content, [a, b, c, d]);
    expect(html).toContain("body of B");
    expect(html).toContain("body of C");
    expect(html).not.toContain("body of D");
    expect(html).toContain("not expanded");
    expect(html).toContain('data-wiki="D"');
  });

  it("caps the characters drawn from embeds at 400,000 and says which note was too large", () => {
    const html = renderMarkdown("![[Big]]\n\n![[Big]]\n", EMBEDS);
    expect((html.match(/class="embed"/g) ?? []).length).toBe(1);
    expect(html).toContain("Big");
    expect(html).toContain("too large");
    expect(html.length).toBeLessThan(400_000);
  });

  it("counts that budget per note, not for the whole session", () => {
    expect(renderMarkdown("![[Big]]", EMBEDS)).toContain('class="embed"');
    expect(renderMarkdown("![[Big]]", EMBEDS)).toContain('class="embed"');
  });

  it("renders an escaped bang as a literal ! and an ordinary link", () => {
    const html = renderMarkdown("\\![[Target]]", EMBEDS);
    expect(html).not.toContain('class="embed"');
    expect(html).toContain('class="wikilink"');
    expect(html).toContain("!<span");
  });

  it("renders an embed inside an inline code span as code", () => {
    const html = renderMarkdown("write `![[Target]]` to embed", EMBEDS);
    expect(html).not.toContain('class="embed"');
    expect(html).toContain("<code>![[Target]]</code>");
  });

  it("treats a bang after a word as the prefix, not as punctuation before a link", () => {
    const html = renderMarkdown("wow![[Target]]", EMBEDS);
    expect(html).toContain('class="embed"');
    expect(html).toContain("wow");
  });

  it("renders an embed inside a fence as text", () => {
    const html = renderMarkdown("```\n![[Target]]\n```", EMBEDS);
    expect(html).not.toContain('class="embed"');
    expect(html).toContain("![[Target]]");
  });

  it("gives the embed its own direction, so the target's language decides it and not the host's", () => {
    const arabic = mk({ id: "ar", title: "ملاحظة", content: "هذا نص عربي داخل الملاحظة.\n" });
    const html = renderMarkdown("English host\n\n![[ملاحظة]]\n", [...EMBEDS, arabic]);
    const root = new DOMParser().parseFromString(`<div id="r">${html}</div>`, "text/html").getElementById("r") as HTMLElement;
    const box = root.querySelector(".embed") as HTMLElement;
    expect(box.getAttribute("dir"), "the box resolves from its first content, the caption").toBe("auto");
    expect(box.querySelector(".embed-body")?.getAttribute("dir"), "the body resolves from its own text").toBe("auto");
    // The caption has no dir of its own on purpose: it inherits the box, which resolved from the title.
    expect(box.querySelector(".embed-caption")?.hasAttribute("dir")).toBe(false);
    // and nothing else in a rendered note may set one
    for (const el of Array.from(root.querySelectorAll("[dir]"))) {
      expect(el.className).toMatch(/embed/);
    }
  });

  it("gives the app's own line in an embed its own direction, so a title in another script cannot flip it", () => {
    // The box resolves from its caption, and the caption here is Arabic while the sentence is English.
    const html = renderMarkdown("Arabic host\n\n![[لم تكتب بعد]]\n", EMBEDS);
    const root = new DOMParser().parseFromString(`<div id="r">${html}</div>`, "text/html").getElementById("r") as HTMLElement;
    const box = root.querySelector(".embed-missing") as HTMLElement;
    expect(box.getAttribute("dir"), "the box still resolves from the Arabic title").toBe("auto");
    expect(box.querySelector(".embed-note")?.getAttribute("dir"), "the English line resolves from itself").toBe("auto");
  });

  it("keeps a task checkbox inside an embed inert", () => {
    const list = mk({ id: "l", title: "List", content: "- [ ] a task line\n" });
    const html = renderMarkdown("![[List]]", [...EMBEDS, list]);
    expect(html).toContain('type="checkbox"');
    expect(html).toContain("disabled");
    expect(html).not.toContain("data-task");
  });
});

describe("a note's properties block", () => {
  it("never draws the colour as a row, and still draws the properties he typed", () => {
    const html = renderMarkdown("---\ncolor: 68\ntags: work\nstatus: done\n---\n\n# Body\n", []);
    expect(html).toContain("tags");
    expect(html).toContain("status");
    expect(html).not.toContain("color");
    expect(html).not.toContain("68");
  });

  it("draws nothing at all when the colour is the only property", () => {
    expect(renderMarkdown("---\ncolor: 68\n---\n\nbody", [])).not.toContain("property");
  });
});

describe("the properties bar shows the basics and what he wrote", () => {
  const basics = { created: new Date(2026, 11, 11, 0, 9).getTime(), updated: new Date(2026, 11, 12, 18, 30).getTime() };
  const keysOf = (html: string) => [...html.matchAll(/class="property-key">([^<]+)</g)].map((m) => m[1]);

  it("draws when it was created and last edited above his own properties", () => {
    const html = renderMarkdown("---\ntags: [work]\n---\nBody text", [], { basics });
    expect(keysOf(html)).toEqual(["created", "updated", "tags"]);
    expect(html).toContain("11 Dec 2026 00:09");
  });

  it("still draws no row for the colour, and shows his value where he wrote one", () => {
    const html = renderMarkdown("---\ncolor: 68\ncreated: the day I started\n---\nBody", [], { basics });
    expect(keysOf(html)).toEqual(["updated", "created"]);
    expect(html).toContain("the day I started");
  });

  it("draws no stamp rows where there is no note behind the text", () => {
    const html = renderMarkdown("---\ntags: [work]\n---\nBody", []);
    expect(keysOf(html)).toEqual(["tags"]);
  });
});
