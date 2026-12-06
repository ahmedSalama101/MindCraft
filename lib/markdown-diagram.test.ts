import { beforeAll, describe, expect, it } from "vitest";
import DOMPurify from "dompurify";
import { DIAGRAM_CLASS, DIAGRAM_ID, renderMarkdown } from "./markdown";

/**
 * A diagram library sanitises its finished SVG with `DOMPurify.sanitize`, and in this app that call lands on
 * the same DOMPurify instance the note renderer uses, so the hook in `lib/markdown.ts` runs over every
 * element of a diagram. These tests drive the hook the way the library does - a sanitize call over finished
 * SVG markup - because `renderMarkdown()` forbids `<svg>` outright (asserted below), which is exactly why
 * the bargain is safe: the note path can never produce the elements it applies to.
 *
 * The config here stands in for the library's: the SVG vocabulary plus HTML inside it.
 */
const LIBRARY = { USE_PROFILES: { svg: true, svgFilters: true, html: true }, ADD_TAGS: ["foreignobject"] };
const HTML_ONLY = { USE_PROFILES: { html: true }, ADD_ATTR: ["style", "role", "aria-label", "data-x"] };

const dom = (html: string) =>
  new DOMParser().parseFromString(`<div id="root">${html}</div>`, "text/html").getElementById("root") as HTMLElement;

const clean = (svg: string, config: typeof LIBRARY | typeof HTML_ONLY = LIBRARY) =>
  dom(DOMPurify.sanitize(svg, config)).firstElementChild as Element | null;

const SVG_OPEN = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 10 10">`;
const wrap = (inner: string, attrs = "") => `<svg ${attrs} xmlns="http://www.w3.org/2000/svg" viewBox="0 0 10 10">${inner}</svg>`;

describe("a diagram's own attributes", () => {
  beforeAll(() => {
    // The hook is installed by the first render, the way it is in the app.
    renderMarkdown("plain", []);
  });

  it("keeps the class, style, id, role, aria and data a diagram is made of", () => {
    const svg = clean(
      wrap(
        `<g class="node default" id="flowchart-A-0">` +
          `<rect class="basic label-container" style="fill:#ECECFF;stroke:#9370DB" width="54" height="54"></rect></g>` +
          `<marker id="arrow" class="marker"><path class="arrowMarkerPath" style="stroke-width: 1"></path></marker>` +
          `<path class="flowchart-link" marker-end="url(#arrow)" style="stroke:#333" d="M0,0L1,1"></path>`,
        `id="mermaid-1" class="flowchart" style="max-width: 231.5px" role="graphics-document document" aria-roledescription="flowchart-v2" data-x="1"`,
      ),
    );
    expect(svg?.getAttribute("id"), "the root's id").toBe("mermaid-1");
    expect(svg?.getAttribute("class"), "the root's class").toBe("flowchart");
    expect(svg?.getAttribute("style"), "the root's sizing").toBe("max-width:231.5px");
    expect(svg?.getAttribute("role"), "what the diagram is").toBe("graphics-document document");
    expect(svg?.getAttribute("aria-roledescription"), "what kind of diagram it is").toBe("flowchart-v2");
    expect(svg?.getAttribute("data-x"), "a data attribute").toBe("1");

    const node = svg?.querySelector("g");
    expect(node?.getAttribute("class"), "a shape's class").toBe("node default");
    expect(node?.getAttribute("id"), "a shape's id").toBe("flowchart-A-0");
    expect(svg?.querySelector("rect")?.getAttribute("style"), "a shape's colours").toBe("fill:#ECECFF;stroke:#9370DB");

    // An arrowhead is a marker the path points at by id. Dropping either id leaves the arrow without a head.
    expect(svg?.querySelector("marker")?.getAttribute("id"), "the marker's id").toBe("arrow");
    expect(svg?.querySelector("path.flowchart-link")?.getAttribute("marker-end"), "the reference to it").toBe("url(#arrow)");
  });

  it("keeps a class by shape, and drops one that is not in the shape", () => {
    const svg = clean(wrap(`<g class="node 1bad x!important ${"b".repeat(50)}"></g>`));
    expect(svg?.querySelector("g")?.getAttribute("class")).toBe("node");
  });

  it("drops a style whose property or value is refused, and keeps one that is not", () => {
    const svg = clean(
      wrap(
        `<g id="a" style="fill:url(#gradient)"></g>` +
          `<g id="b" style="position:fixed"></g>` +
          `<g id="c" style="fill:expression(alert(1))"></g>` +
          `<g id="d" style="fill:red;stroke:blue"></g>`,
      ),
    );
    expect(svg?.querySelector("#a")?.hasAttribute("style"), "a url in the value").toBe(false);
    expect(svg?.querySelector("#b")?.hasAttribute("style"), "a property a diagram does not set").toBe(false);
    expect(svg?.querySelector("#c")?.hasAttribute("style"), "an expression").toBe(false);
    expect(svg?.querySelector("#d")?.getAttribute("style"), "two properties it does set").toBe("fill:red;stroke:blue");
  });

  it("keeps aria-* and role inside an svg, and still drops tabindex", () => {
    const svg = clean(wrap(`<rect class="node" role="img" aria-label="Start" aria-describedby="d1" tabindex="0"></rect>`));
    const rect = svg?.querySelector("rect");
    expect(rect?.getAttribute("role")).toBe("img");
    expect(rect?.getAttribute("aria-label")).toBe("Start");
    expect(rect?.getAttribute("aria-describedby")).toBe("d1");
    expect(rect?.hasAttribute("tabindex"), "a focusable node is an interaction surface this does not open").toBe(false);
  });

  it("does not widen anything outside an svg", () => {
    const div = clean(
      `<div class="nodeLabel" style="fill:red" role="img" aria-label="Start" data-x="1" id="flowchart-A-0">Start</div>`,
      HTML_ONLY,
    );
    expect(div?.textContent, "the element itself survives the html profile").toBe("Start");
    expect(div?.hasAttribute("class"), "a class").toBe(false);
    expect(div?.hasAttribute("style"), "a style").toBe(false);
    expect(div?.hasAttribute("role"), "a role").toBe(false);
    expect(div?.hasAttribute("aria-label"), "an aria label").toBe(false);
    expect(div?.hasAttribute("data-x"), "a data attribute").toBe(false);
    expect(div?.hasAttribute("id"), "an id").toBe(false);
  });

  it("cannot be reached from a note's own raw HTML, because the renderer never produces an svg", () => {
    const html = renderMarkdown(`before\n\n${wrap(`<rect class="node" style="fill:red" role="img" aria-label="x"></rect>`)}\n\nafter`, []);
    expect(html).not.toMatch(/<svg/i);
    expect(html).not.toMatch(/<rect/i);
    expect(html, "the markup is shown as text, not rendered").toContain("&lt;svg");
  });
});

describe("the two shapes themselves", () => {
  it("accepts the names a diagram library generates and refuses the ones that would carry a payload", () => {
    // Mermaid names its parts in camelCase (`nodeLabel`, `labelBkg`, `edgeLabel`), so an uppercase letter is
    // part of the shape; what the shape keeps out is anything that could carry a payload.
    expect(DIAGRAM_CLASS.test("nodeLabel")).toBe(true);
    expect(DIAGRAM_CLASS.test("label-container")).toBe(true);
    expect(DIAGRAM_CLASS.test("a b")).toBe(false);
    expect(DIAGRAM_CLASS.test("1node")).toBe(false);
    expect(DIAGRAM_CLASS.test('a" onload="alert(1)')).toBe(false);
    expect(DIAGRAM_ID.test("mermaid-1_flowchart-v2-pointEnd")).toBe(true);
    expect(DIAGRAM_ID.test("flowchart-A-0")).toBe(true);
    expect(DIAGRAM_ID.test("a\" onclick=\"alert(1)")).toBe(false);
    expect(DIAGRAM_ID.test("a b")).toBe(false);
    expect(SVG_OPEN).toContain("svg");
  });
});
