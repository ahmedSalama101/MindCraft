import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { renderMarkdown } from "./markdown";
import { hydrateMermaid } from "./mermaid-hydrate";
import { DIAGRAM_CLASS, ERROR_CLASS, MAX_MERMAID_CHARS, STATE_ATTR, THEME_ATTR, normaliseRules, stripDiagramStyle } from "./mermaid";
import type { Note } from "./notes";

/** The mermaid chunk is the one thing here that cannot run in jsdom: it measures text with `getBBox` and
 *  draws into a real SVG surface. Everything this app owns around it - recognising the fence, replacing
 *  it with a box, installing the rules it hands back, and falling back to the code block when it refuses -
 *  is what these tests are for, so the module is replaced with one that returns a diagram shaped like the
 *  real one, stylesheet included. */
const { renderMock, initializeMock } = vi.hoisted(() => ({ renderMock: vi.fn(), initializeMock: vi.fn() }));
vi.mock("mermaid", () => ({ default: { initialize: initializeMock, render: renderMock } }));

/** jsdom has neither constructable stylesheets nor `document.adoptedStyleSheets`, and installing them is
 *  the only route this feature has to a styled diagram under the app's policy. The stand-in is the
 *  smallest thing that behaves like the real one: `replaceSync` keeps the rules, the document keeps the
 *  sheets. */
class StandInSheet {
  rules = "";
  replaceSync(rules: string) {
    this.rules = rules;
  }
}

type WithSheets = Document & { __sheets?: unknown[] };

beforeAll(() => {
  (globalThis as unknown as { CSSStyleSheet: unknown }).CSSStyleSheet = StandInSheet;
  Object.defineProperty(Document.prototype, "adoptedStyleSheets", {
    configurable: true,
    get(this: WithSheets) {
      this.__sheets ??= [];
      return this.__sheets;
    },
    set(this: WithSheets, value: unknown[]) {
      this.__sheets = value;
    },
  });
});

afterAll(() => {
  delete (Document.prototype as unknown as { adoptedStyleSheets?: unknown }).adoptedStyleSheets;
});

const sheets = (): StandInSheet[] => ((document as WithSheets).__sheets ?? []) as StandInSheet[];

/** One marker per test, so a stylesheet installed by an earlier test can never be mistaken for this one's:
 *  a different marker is different rules, which is what makes the install-once behaviour observable. */
let marker = 0;

const NOTES: Note[] = [];

/** A diagram the shape mermaid returns: the SVG, and its rules scoped to the diagram's own id. */
function fakeSvg(id: string): string {
  return `<svg id="${id}" class="flowchart"><style>#${id} .node rect{fill:rgb(${marker},0,0)}</style><g class="node"><rect width="10" height="10"/></g></svg>`;
}

beforeEach(() => {
  marker += 1;
  renderMock.mockReset();
  renderMock.mockImplementation(async (id: string) => ({ svg: fakeSvg(id) }));
  document.documentElement.classList.remove("light");
});

/** The rendered note as a DOM, the way the reader ends up with it. */
function dom(src: string): HTMLElement {
  const doc = new DOMParser().parseFromString(`<div id="root">${renderMarkdown(src, NOTES)}</div>`, "text/html");
  const root = doc.getElementById("root") as HTMLElement;
  document.body.replaceChildren(root);
  return root;
}

const FENCE = ["```mermaid", "graph TD", "  A[Start] --> B{Choice}", "```"].join("\n");

describe("a ```mermaid fence", () => {
  it("is recognised by the renderer as its own code block, and left uncoloured", () => {
    const root = dom(FENCE);
    const pre = root.querySelector("pre");
    const code = root.querySelector("pre code");
    expect(code?.className).toBe("language-mermaid");
    expect(code?.textContent).toBe("graph TD\n  A[Start] --> B{Choice}");
    // settled, not pending: the highlighter has no mermaid grammar and must not wait for one
    expect(pre?.getAttribute("data-hl")).toBe("settled");
  });

  it("becomes a box holding the diagram, with the code block kept and hidden", async () => {
    const root = dom(FENCE);
    const drawn = await hydrateMermaid(root);

    expect(drawn).toBe(1);
    const block = root.querySelector(`[${STATE_ATTR}]`);
    expect(block?.getAttribute(STATE_ATTR)).toBe("settled");
    expect(block?.getAttribute(THEME_ATTR)).toBe("dark");
    expect(block?.querySelector(`.${DIAGRAM_CLASS} svg`)).not.toBeNull();
    expect(block?.querySelector("pre")?.hasAttribute("hidden")).toBe(true);
    expect(block?.querySelector(`.${ERROR_CLASS}`)).toBeNull();
    // the source is still there, one unhide away
    expect(block?.querySelector("pre code")?.textContent).toContain("A[Start]");
  });

  it("is drawn twice - once to read its stylesheet, once with the stylesheet in place", async () => {
    const root = dom(FENCE);
    await hydrateMermaid(root);
    // mermaid measures its labels with the rules applied; with them refused the boxes come out wrong, so
    // the first pass only reads them and the second is the diagram the reader sees.
    expect(renderMock).toHaveBeenCalledTimes(2);
    expect(initializeMock).toHaveBeenCalledWith(expect.objectContaining({ securityLevel: "strict", startOnLoad: false }));
  });

  it("carries no stylesheet of its own, and its rules are installed once for the class", async () => {
    const root = dom(FENCE);
    const before = sheets().length;
    await hydrateMermaid(root);

    expect(root.querySelector(`.${DIAGRAM_CLASS} style`)).toBeNull();
    expect(sheets().length).toBe(before + 1);
    expect(sheets()[sheets().length - 1].rules).toContain(`.${DIAGRAM_CLASS} .node rect`);

    // a second diagram of the same kind installs nothing and draws in one pass
    const two = dom(`${FENCE}\n\n${FENCE}`);
    renderMock.mockClear();
    await hydrateMermaid(two);
    expect(sheets().length).toBe(before + 1);
    expect(renderMock).toHaveBeenCalledTimes(2);
  });

  it("is not drawn again on a second pass", async () => {
    const root = dom(FENCE);
    await hydrateMermaid(root);
    renderMock.mockClear();
    expect(await hydrateMermaid(root)).toBe(0);
    expect(renderMock).not.toHaveBeenCalled();
  });

  it("is drawn again for the other theme", async () => {
    const root = dom(FENCE);
    await hydrateMermaid(root);
    renderMock.mockClear();

    document.documentElement.classList.add("light");
    expect(await hydrateMermaid(root)).toBe(1);
    expect(renderMock).toHaveBeenCalledTimes(2);
    expect(root.querySelector(`[${STATE_ATTR}]`)?.getAttribute(THEME_ATTR)).toBe("light");
    expect(initializeMock).toHaveBeenLastCalledWith(expect.objectContaining({ theme: "default" }));
  });
});

describe("a diagram mermaid cannot draw", () => {
  it("falls back to the code block with a visible error, and the note still reads", async () => {
    renderMock.mockRejectedValue(new Error("No diagram type detected matching given configuration\n  at line 1\n  at line 2"));
    const root = dom(`before the fence\n\n${FENCE}\n\nafter the fence`);
    const drawn = await hydrateMermaid(root);

    expect(drawn).toBe(0);
    const block = root.querySelector(`[${STATE_ATTR}]`);
    expect(block?.getAttribute(STATE_ATTR)).toBe("error");
    const error = block?.querySelector(`.${ERROR_CLASS}`);
    expect(error?.textContent).toContain("No diagram type detected matching given configuration");
    // the first line of the reason, not the whole grammar dump
    expect(error?.textContent).not.toContain("at line 2");
    expect(block?.querySelector("pre")?.hasAttribute("hidden")).toBe(false);
    expect(block?.querySelector("pre code")?.textContent).toContain("A[Start]");
    expect(block?.querySelector(`.${DIAGRAM_CLASS}`)?.childElementCount).toBe(0);
    expect(root.textContent).toContain("before the fence");
    expect(root.textContent).toContain("after the fence");
  });

  it("refuses a fence longer than the cap without asking mermaid to read it", async () => {
    const root = dom(`\`\`\`mermaid\n${"a".repeat(MAX_MERMAID_CHARS + 1)}\n\`\`\``);
    expect(await hydrateMermaid(root)).toBe(0);
    expect(renderMock).not.toHaveBeenCalled();
    expect(root.querySelector(`.${ERROR_CLASS}`)?.textContent).toContain(`longer than ${MAX_MERMAID_CHARS}`);
  });

  it("refuses an empty fence", async () => {
    const root = dom("```mermaid\n\n```");
    expect(await hydrateMermaid(root)).toBe(0);
    expect(renderMock).not.toHaveBeenCalled();
    expect(root.querySelector(`.${ERROR_CLASS}`)?.textContent).toContain("the fence is empty");
  });
});

describe("notes without a diagram", () => {
  it("leave mermaid alone", async () => {
    const root = dom("```ts\nconst a = 1;\n```\n\ntext");
    expect(await hydrateMermaid(root)).toBe(0);
    expect(renderMock).not.toHaveBeenCalled();
    expect(root.querySelector(`[${STATE_ATTR}]`)).toBeNull();
    expect(root.querySelector("pre code")?.className).toBe("language-ts");
  });
});

describe("the stylesheet mermaid hands back", () => {
  it("is separated from the SVG", () => {
    const { svg, css } = stripDiagramStyle(fakeSvg("mc-mermaid-7"));
    expect(css).toContain("#mc-mermaid-7 .node rect");
    expect(svg).not.toContain("<style");
    expect(svg).toContain('class="flowchart"');
  });

  it("is re-scoped from the diagram's id to the box's class", () => {
    const rules = normaliseRules("#mc-mermaid-7 .node rect{fill:red}", "mc-mermaid-7");
    expect(rules).toBe(`.${DIAGRAM_CLASS} .node rect{fill:red}`);
    // a different diagram's id is untouched, so one sheet can never reach into another diagram's rules
    expect(normaliseRules("#mc-mermaid-8 .node{fill:red}", "mc-mermaid-7")).toBe("#mc-mermaid-8 .node{fill:red}");
  });

  it("leaves a reference to an element inside the diagram alone", () => {
    // mermaid paints a node's edge with `url(#<id>-gradient)`. That is a reference to the diagram's own
    // gradient, not a selector, and the SVG keeps its id, so rewriting it would break the stroke.
    const rules = normaliseRules("#mc-mermaid-7 .node rect{stroke:url(#mc-mermaid-7-gradient)}", "mc-mermaid-7");
    expect(rules).toBe(`.${DIAGRAM_CLASS} .node rect{stroke:url(#mc-mermaid-7-gradient)}`);
  });
});
