import { describe, expect, it } from "vitest";
import { renderMarkdown } from "./markdown";
import type { Note } from "./notes";

const NOTES: Note[] = [
  { id: "a1", title: "Ideas", folder: "", content: "", created: 0, updated: 0 },
  { id: "b2", title: "Host", folder: "", content: "![[Inner]]\n", created: 0, updated: 0 },
  { id: "c3", title: "Inner", folder: "", content: "Inner text[^x]\n\n[^x]: Inner note.\n", created: 0, updated: 0 },
];

const parse = (html: string) => new DOMParser().parseFromString(`<div id="root">${html}</div>`, "text/html").getElementById("root") as HTMLElement;

describe("renderMarkdown: footnotes", () => {
  it("draws the reference as a number and the definition in a list at the end", () => {
    const html = renderMarkdown("Text[^1].\n\n[^1]: The note.\n", NOTES);
    const root = parse(html);
    const ref = root.querySelector("sup.footnote-ref");
    expect(ref?.textContent).toBe("1");
    expect(ref?.querySelector("a")?.getAttribute("href")).toMatch(/^#fn-/);
    const item = root.querySelector(".footnotes li");
    expect(item?.textContent).toContain("The note.");
    // The definition is not left behind as its own paragraph.
    expect(root.textContent).not.toContain("[^1]:");
  });

  it("numbers by the order the references are read, not the order the definitions are written", () => {
    const html = renderMarkdown("A[^b] then B[^a].\n\n[^a]: first written\n[^b]: second written\n", NOTES);
    const root = parse(html);
    const refs = Array.from(root.querySelectorAll("sup.footnote-ref")).map((r) => r.textContent);
    expect(refs).toEqual(["1", "2"]);
    const items = Array.from(root.querySelectorAll(".footnotes li")).map((li) => li.textContent ?? "");
    expect(items[0]).toContain("second written");
    expect(items[1]).toContain("first written");
  });

  it("gives a footnote cited twice one number and one id", () => {
    const html = renderMarkdown("One[^a] and two[^a].\n\n[^a]: same\n", NOTES);
    const root = parse(html);
    const refs = Array.from(root.querySelectorAll("sup.footnote-ref"));
    expect(refs.map((r) => r.textContent)).toEqual(["1", "1"]);
    expect(refs.filter((r) => r.id).length).toBe(1);
    expect(root.querySelectorAll(".footnotes li").length).toBe(1);
  });

  it("does not draw a definition nothing points at", () => {
    const html = renderMarkdown("no references here\n\n[^unused]: orphan\n", NOTES);
    expect(html).not.toContain("orphan");
    expect(html).not.toContain("footnotes");
  });

  it("says a reference has no definition instead of dropping it", () => {
    const html = renderMarkdown("A claim[^missing].\n", NOTES);
    expect(html).toContain("footnote-missing");
    expect(html).toContain("missing");
  });

  it("renders the definition's own markdown", () => {
    const html = renderMarkdown("x[^1]\n\n[^1]: with **bold** and [[Ideas]]\n", NOTES);
    const root = parse(html);
    const item = root.querySelector(".footnotes li") as HTMLElement;
    expect(item.querySelector("strong")?.textContent).toBe("bold");
    expect(item.querySelector(".wikilink")).not.toBeNull();
  });

  it("reads a definition that continues on indented lines", () => {
    const html = renderMarkdown("x[^1]\n\n[^1]: first line\n    second line\n", NOTES);
    expect(parse(html).querySelector(".footnotes li")?.textContent).toContain("first line second line");
  });

  it("keeps the ids unique between two rendered notes on one page", () => {
    const a = renderMarkdown("x[^1]\n\n[^1]: one\n", NOTES);
    const b = renderMarkdown("y[^1]\n\n[^1]: two\n", NOTES);
    const idA = /id="(fn-[^"]+)"/.exec(a)?.[1];
    const idB = /id="(fn-[^"]+)"/.exec(b)?.[1];
    expect(idA).toBeTruthy();
    expect(idB).toBeTruthy();
    expect(idA).not.toBe(idB);
  });

  it("keeps an embedded note's footnotes inside the embed", () => {
    const html = renderMarkdown("![[Inner]]\n", NOTES);
    const root = parse(html);
    const embed = root.querySelector(".embed-body") as HTMLElement;
    expect(embed.querySelector(".footnotes")).not.toBeNull();
    expect(embed.textContent).toContain("Inner note.");
    // The host has no footnote list of its own: the embedded note's references are not the host's.
    expect(root.querySelectorAll(":scope > .footnotes").length).toBe(0);
  });

  it("leaves `[^1]` inside a fenced block as code", () => {
    const html = renderMarkdown("```\n[^1]: not a footnote\n```\n", NOTES);
    expect(html).toContain("[^1]: not a footnote");
    expect(html).not.toContain("footnotes");
  });

  it("does not mistake an ordinary link for a footnote", () => {
    const html = renderMarkdown("[a link](https://example.com) and [[Ideas]]\n", NOTES);
    expect(html).not.toContain("footnote-ref");
    expect(html).toContain("wikilink");
  });
});
