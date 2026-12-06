import { describe, expect, it } from "vitest";
import { ALLOWED_CLASSES, MATH_CLASS, lexBlocks, renderChunks, renderMarkdown, safeMathStyle } from "./markdown";
import { hydrateMath } from "./math-hydrate";
import { HL_ATTR, HL_PENDING, HL_SETTLED, hydrateHighlight } from "./highlight-hydrate";
import { MATH_PENDING_CLASS, MATH_SETTLED_ATTR, MATH_TEX_ATTR } from "./math";
import { TOKEN_CLASSES, MAX_HIGHLIGHT_CHARS } from "./highlight";
import type { Note } from "./notes";

const mk = (over: Partial<Note>): Note => ({ id: "a1", title: "Ideas", folder: "", content: "", created: 0, updated: 0, ...over });
const NOTES: Note[] = [mk({ id: "a1", title: "Ideas" }), mk({ id: "b2", title: "Welcome to MindCraft" })];

const html = (src: string) => renderMarkdown(src, NOTES);

/** The rendered string as a DOM, so assertions are about elements and classes rather than substrings. */
function dom(src: string): HTMLElement {
  const doc = new DOMParser().parseFromString(`<div id="root">${html(src)}</div>`, "text/html");
  return doc.getElementById("root") as HTMLElement;
}

/** The rendered string with its formulas hydrated, which is the state a reader ends up looking at. */
async function domHydrated(src: string): Promise<HTMLElement> {
  const root = dom(src);
  document.body.appendChild(root);
  await hydrateHighlight(root);
  await hydrateMath(root);
  return root;
}

describe("fenced code: highlighting", () => {
  it("highlights a javascript fence with this app's own token classes", async () => {
    const root = await domHydrated("```js\nconst answer = 42; // the number\n```");
    const code = root.querySelector("pre code");
    expect(code?.className).toBe("language-js");
    expect(root.querySelector(".tok-keyword")?.textContent).toBe("const");
    expect(root.querySelector(".tok-number")?.textContent).toBe("42");
    expect(root.querySelector(".tok-comment")?.textContent).toContain("the number");
    // no library class names leak into the reader
    expect(root.innerHTML).not.toContain("hljs");
    expect(root.innerHTML).not.toContain("token");
  });

  it("uses the class names it declares, and only those", async () => {
    const root = await domHydrated("```ts\nconst x: string = `a${1}`;\n```\n\n```css\na { color: red }\n```");
    const used = Array.from(root.querySelectorAll("span")).flatMap((el) => Array.from(el.classList));
    expect(used.length).toBeGreaterThan(0);
    for (const name of used) expect(TOKEN_CLASSES).toContain(name);
  });

  it("aliases a language name onto the grammar that reads it", async () => {
    const root = await domHydrated("```sh\necho hello\n```");
    expect(root.querySelector("pre code")?.className).toBe("language-sh");
    expect(root.querySelector(".tok-type, .tok-function, .tok-keyword, .tok-string")).toBeTruthy();
  });

  it("leaves an unknown language as escaped text with its own class", async () => {
    const root = await domHydrated("```nosuchlang\nconst a = 1 < 2;\n```");
    const code = root.querySelector("pre code");
    expect(code?.className).toBe("language-nosuchlang");
    expect(code?.querySelector("span")).toBeNull();
    expect(code?.textContent).toBe("const a = 1 < 2;");
  });

  it("keeps a fence with no language plain", async () => {
    const root = await domHydrated("```\nplain text\n```");
    const code = root.querySelector("pre code");
    expect(code?.className).toBe("");
    expect(code?.textContent).toBe("plain text");
  });

  it("escapes everything inside the fence", () => {
    const out = html('```js\nconst s = "<img src=x onerror=alert(1)>";\n```');
    expect(out).not.toContain("<img");
    expect(out).toContain("&lt;img");
  });

  it("does not make a wiki link or a tag out of code-block text", async () => {
    const root = await domHydrated("```md\nsee [[Ideas]] and #atag\n```");
    expect(root.querySelector("[data-wiki]")).toBeNull();
    expect(root.querySelector(".wikilink")).toBeNull();
    expect(root.querySelector(".tag")).toBeNull();
    expect(root.textContent).toContain("[[Ideas]]");
  });

  it("sanitises the language name out of the class attribute", async () => {
    const root = await domHydrated('```js" onmouseover="alert(1)\nx\n```');
    const code = root.querySelector("pre code");
    expect(code?.getAttribute("onmouseover")).toBeNull();
    // The info string's first word is `js"`, which is not a language name, so the block keeps no class
    // rather than a class built out of an attribute break-out.
    expect(code?.className).toBe("");
  });

  it("does not highlight a block past the size cap, and still shows every character", async () => {
    const body = "const a = 1;\n".repeat(Math.ceil((MAX_HIGHLIGHT_CHARS + 10) / 13));
    const root = await domHydrated("```js\n" + body + "```");
    const code = root.querySelector("pre code");
    expect(code?.querySelector("span")).toBeNull();
    expect(code?.textContent).toBe(body.replace(/\n$/, ""));
  });
});

describe("math: rendering", () => {
  it("renders inline $…$ as a formula with a readable label", async () => {
    const root = await domHydrated("the area is $\\pi r^2$ exactly");
    const math = root.querySelector(".math");
    expect(math).toBeTruthy();
    expect(math?.getAttribute("role")).toBe("math");
    expect(math?.getAttribute("aria-label")).toBe("\\pi r^2");
    expect(math?.querySelector(".katex")).toBeTruthy();
    expect(root.textContent).toContain("the area is");
  });

  it("renders a multi-line $$ block as its own display block", async () => {
    const root = await domHydrated("before\n\n$$\n\\frac{a}{b} = c\n$$\n\nafter");
    const math = root.querySelector(".math-block");
    expect(math).toBeTruthy();
    expect(math?.querySelector(".katex-display")).toBeTruthy();
    // its own block, so the paragraphs around it are not merged into it
    expect(root.querySelectorAll("p").length).toBe(2);
  });

  it("renders a one-line $$…$$ block", async () => {
    const root = await domHydrated("$$E = mc^2$$");
    expect(root.querySelector(".math-block")).toBeTruthy();
  });

  it("never treats money as math", async () => {
    for (const text of ["it costs $5 and $10", "price: $5.00", "from $3 to $4"]) {
      const root = await domHydrated(text);
      expect(root.querySelector(".math"), text).toBeNull();
      expect(root.textContent).toContain(text.slice(0, 4));
    }
  });

  it("leaves a lone $$ in prose as text", async () => {
    const root = await domHydrated("a lone $$ in a sentence");
    expect(root.querySelector(".math")).toBeNull();
    expect(root.textContent?.trim()).toBe("a lone $$ in a sentence");
  });

  it("never renders math inside inline code", async () => {
    const root = await domHydrated("write `$x^2$` to mean a formula");
    expect(root.querySelector(".math")).toBeNull();
    expect(root.querySelector("code")?.textContent).toBe("$x^2$");
  });

  it("never renders math inside a fenced code block", async () => {
    const root = await domHydrated("```md\n$x^2$ and $$\ny\n$$\n```");
    expect(root.querySelector(".math")).toBeNull();
    expect(root.querySelector("pre code")?.textContent).toContain("$x^2$");
  });

  it("never renders math inside a wiki link", async () => {
    const root = await domHydrated("[[$x$]]");
    const link = root.querySelector(".wikilink");
    expect(link).toBeTruthy();
    expect(link?.getAttribute("data-wiki")).toBe("$x$");
    expect(root.querySelector(".math")).toBeNull();
  });

  it("renders math inside the text of an ordinary link without breaking the link", async () => {
    const root = await domHydrated("[the value $x$](https://example.com/a)");
    const a = root.querySelector("a");
    expect(a?.getAttribute("href")).toBe("https://example.com/a");
    expect(a?.querySelector(".math")).toBeTruthy();
  });

  it("shows an invalid formula as a visible error and never throws", async () => {
    const root = await domHydrated("before $\\frac{1}{$ after");
    const err = root.querySelector(".math-error");
    expect(err).toBeTruthy();
    expect(err?.textContent).toContain("\\frac{1}{");
    expect(root.textContent).toContain("before");
    expect(root.textContent).toContain("after");
  });

  it("keeps a formula inside an Arabic paragraph without disturbing the text around it", async () => {
    const root = await domHydrated("المعادلة $x^2$ تساوي مربع المتغير.");
    const p = root.querySelector("p");
    expect(p?.textContent).toContain("المعادلة");
    expect(p?.textContent).toContain("تساوي مربع المتغير.");
    expect(p?.querySelector(".math")).toBeTruthy();
  });
});

describe("math: placeholder now, KaTeX when its chunk lands", () => {
  it("emits a placeholder that carries the LaTeX and no KaTeX markup", () => {
    // red first: the synchronous render must not contain a single byte of KaTeX's output, which is what
    // keeps it out of the initial bundle.
    const root = dom("the area is $\\pi r^2$ exactly");
    const math = root.querySelector(".math");
    expect(math?.classList.contains(MATH_PENDING_CLASS)).toBe(true);
    expect(math?.getAttribute(MATH_TEX_ATTR)).toBe("\\pi r^2");
    expect(math?.getAttribute("aria-label")).toBe("\\pi r^2");
    // the reader sees the LaTeX itself for that moment, never an empty box
    expect(math?.textContent).toBe("\\pi r^2");
    expect(root.querySelector(".katex")).toBeNull();
    expect(root.querySelector(".katex-display")).toBeNull();
  });

  it("hydrates the placeholder into the same markup the synchronous path produced", async () => {
    const root = dom("the area is $\\pi r^2$ exactly");
    document.body.appendChild(root);
    const hydrated = await hydrateMath(root);
    expect(hydrated).toBe(1);
    const math = root.querySelector(".math");
    expect(math?.classList.contains(MATH_PENDING_CLASS)).toBe(false);
    expect(math?.querySelector(".katex")).toBeTruthy();
    expect(math?.getAttribute("aria-label")).toBe("\\pi r^2");
    // the label survives hydration, so the formula still reads the same to a screen reader
    expect(root.textContent).toContain("the area is");
  });

  it("marks the container settled, so a test can wait instead of sleeping", async () => {
    const root = dom("before\n\n$$\nx^2\n$$\n\nafter");
    root.classList.add("prose-md");
    document.body.appendChild(root);
    expect(root.getAttribute(MATH_SETTLED_ATTR)).toBeNull();
    await hydrateMath(root);
    expect(root.getAttribute(MATH_SETTLED_ATTR)).toBe("settled");
    expect(root.querySelector(".math-block .katex-display")).toBeTruthy();
  });

  it("hydrates every formula in a note, and is safe to run twice", async () => {
    const root = dom("$x$ and $y$ and $z$");
    document.body.appendChild(root);
    expect(await hydrateMath(root)).toBe(3);
    expect(await hydrateMath(root)).toBe(0);
    expect(root.querySelectorAll(".katex").length).toBe(3);
    expect(root.querySelectorAll("." + MATH_PENDING_CLASS).length).toBe(0);
  });

  it("a formula that does not parse becomes a visible error after hydration", async () => {
    const root = dom("before $\\frac{1}{$ after");
    document.body.appendChild(root);
    await hydrateMath(root);
    const err = root.querySelector(".math-error");
    expect(err).toBeTruthy();
    expect(err?.textContent).toContain("\\frac{1}{");
    expect(err?.getAttribute("title")).toContain("KaTeX");
  });
});

describe("math: the sanitiser's one opening", () => {
  it("keeps the inline styles KaTeX lays a formula out with", async () => {
    const root = await domHydrated("$\\frac{a}{b}$");
    const styled = root.querySelector(".math [style]");
    expect(styled).toBeTruthy();
    expect(styled?.getAttribute("style")).toMatch(/^(height|top|vertical-align|margin|padding|min-width|border-bottom-width):/);
  });

  it("drops every style attribute outside a formula", async () => {
    const root = await domHydrated('<span style="color:red">x</span>');
    expect(root.querySelector("[style]")).toBeNull();
  });

  it("drops a style property that is not on the formula list", () => {
    expect(safeMathStyle("height:1em;color:#c00")).toBe("height:1em;color:#c00");
    expect(safeMathStyle("position:fixed")).toBeNull();
    expect(safeMathStyle("height:1em;background:url(https://evil.example/x)")).toBeNull();
    expect(safeMathStyle("height:1em;behavior:expression(alert(1))")).toBeNull();
    expect(safeMathStyle("height:1em;color:var(--x)")).toBeNull();
  });

  it("labels only the formula wrapper, and hides only KaTeX's own glyphs from a reader", async () => {
    const root = await domHydrated("$x$ <span aria-label=\"not a formula\">y</span>");
    expect(root.querySelectorAll("[aria-label]").length).toBe(1);
    expect(root.querySelector("[aria-label]")?.classList.contains("math")).toBe(true);
    const hidden = root.querySelectorAll("[aria-hidden]");
    expect(hidden.length).toBeGreaterThan(0);
    for (const el of Array.from(hidden)) expect(el.closest(".math")).toBeTruthy();
  });

  it("does not let KaTeX's trust-based escape hatches produce a link or a class", async () => {
    for (const src of ["$\\href{javascript:alert(1)}{click}$", "$\\htmlClass{evil}{x}$", "$\\htmlStyle{position:fixed}{x}$", "$\\includegraphics{https://evil.example/x.png}$"]) {
      const root = await domHydrated(src);
      expect(root.querySelector("a"), src).toBeNull();
      expect(root.querySelector("img"), src).toBeNull();
      expect(root.querySelector(".evil"), src).toBeNull();
      expect(Array.from(root.querySelectorAll("[style]")).filter((el) => !el.closest(".math")), src).toEqual([]);
      expect(root.querySelector("[href]"), src).toBeNull();
    }
  });

  it("has a reviewed class list, and a formula's own vocabulary is the only thing let through by shape", () => {
    // The list is asserted so that widening it is a deliberate edit in the diff, not a side effect.
    expect([...ALLOWED_CLASSES].sort()).toEqual(
      [
        "wikilink", "missing", "attach-img", "attach-missing", "math", "math-block", "math-error", "math-pending",
        // transclusion's own elements (ADR-0022)
        "embed", "embed-caption", "embed-body", "embed-note", "embed-missing", "embed-circular", "embed-refused",
        // Obsidian parity (ADR-0026): a callout's box, title and body; the properties block a note's
        // frontmatter is drawn as; the footnote list; and the two anchors a link can land on.
        "callout", "callout-title", "callout-body",
        "properties", "property", "property-key", "property-value", "property-item", "property-empty",
        "footnotes", "footnote-ref", "footnote-item", "footnote-back", "footnote-missing",
        "block-anchor", "block-ref",
        ...TOKEN_CLASSES,
      ].sort(),
    );
    expect(MATH_CLASS.test("mfrac")).toBe(true);
    expect(MATH_CLASS.test("vlist-t2")).toBe(true);
    expect(MATH_CLASS.test("Evil-Class")).toBe(false);
    expect(MATH_CLASS.test("a".repeat(30))).toBe(false);
  });
});

describe("lexBlocks: the top-level blocks a live preview can key on", () => {
  it("returns block tokens, with inline content parsed inside them and never at the top level", () => {
    const blocks = lexBlocks("# Title\n\nsome **bold** text\n\n- one\n- two\n");
    expect(blocks.map((t) => t.type)).toEqual(["heading", "paragraph", "space", "list"]);
    expect(blocks.some((t) => t.type === "strong")).toBe(false);
  });

  it("gives a display formula its own top-level block", () => {
    const blocks = lexBlocks("before\n\n$$\nx^2\n$$\n\nafter");
    expect(blocks.map((t) => t.type)).toEqual(["paragraph", "space", "mathBlock", "paragraph"]);
  });

  it("keeps the blocks around a formula as separate blocks", () => {
    const blocks = lexBlocks("# H\n\ntext one\n\n$$\na\n$$\n\ntext two\n\n## H2\n");
    expect(blocks.map((t) => t.type).filter((t) => t !== "space")).toEqual(["heading", "paragraph", "mathBlock", "paragraph", "heading"]);
  });

  it("does not see $$ inside a fenced code block", () => {
    const blocks = lexBlocks("```md\n$$\nx\n$$\n```\n");
    expect(blocks.map((t) => t.type)).toEqual(["code"]);
  });

  it("does not make a block out of inline math", () => {
    const blocks = lexBlocks("the value $x$ is small");
    expect(blocks.map((t) => t.type)).toEqual(["paragraph"]);
  });
});

describe("renderChunks: a fence or a formula is never cut in half", () => {
  it("keeps a fenced block that straddles the chunk boundary in one chunk", () => {
    const filler = "filler paragraph with words in it.\n\n".repeat(7_000);
    const content = filler + "```js\n" + "const a = 1;\n".repeat(500) + "```\n\n" + filler;
    const chunks = renderChunks(content);
    expect(chunks.join("")).toBe(content);
    for (const chunk of chunks) {
      const fences = (chunk.match(/^ {0,3}```/gm) ?? []).length;
      expect(fences % 2, "every chunk holds whole fences").toBe(0);
    }
  });

  it("keeps a display formula that straddles the chunk boundary in one chunk", () => {
    const filler = "filler paragraph with words in it.\n\n".repeat(7_000);
    const content = filler + "$$\n" + "a + b = c\n\n".repeat(2_000) + "$$\n\n" + filler;
    const chunks = renderChunks(content);
    expect(chunks.join("")).toBe(content);
    for (const chunk of chunks) {
      const fences = (chunk.match(/^ {0,3}\$\$[ \t]*$/gm) ?? []).length;
      expect(fences % 2, "every chunk holds whole formulas").toBe(0);
    }
  });
});

describe("a 5,000-line note stays usable", () => {
  it("renders in bounded time, with code blocks and formulas in it", async () => {
    const parts: string[] = [];
    for (let i = 0; i < 130; i++) {
      parts.push(`## Section ${i}\n\ntext with a [[Ideas]] link and $a_${i}^2$ math\n`);
      parts.push("```ts\n" + Array.from({ length: 40 }, (_, n) => `const v${n}: number = ${n};`).join("\n") + "\n```\n");
    }
    const note = parts.join("\n");
    const lines = note.split("\n").length;
    expect(lines).toBeGreaterThan(4_900);
    const started = performance.now();
    const out = html(note);
    const elapsed = performance.now() - started;
    // Reported in the PR; the bound is only here so a catastrophic regression fails the suite.
    console.log(`5,000-line note: ${lines} lines, ${note.length} chars, rendered in ${elapsed.toFixed(0)} ms`);
    // the render carries no colouring and no KaTeX: both land after the note has painted
    expect(out).toContain('data-hl="pending"');
    expect(out).not.toContain("tok-");
    expect(out).toContain('class="math math-pending"');
    // KaTeX is not part of this render: the formulas are placeholders until its chunk lands
    expect(out).not.toContain("katex");
    expect(elapsed).toBeLessThan(4_000);
  });
});
