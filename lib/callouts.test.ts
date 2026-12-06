import { describe, expect, it } from "vitest";
import { CALLOUT_TITLES, CALLOUT_TYPES, calloutKind, isKnownCallout, parseCalloutHeader, renderCallout } from "./callouts";
import { renderMarkdown } from "./markdown";
import type { Note } from "./notes";

const NOTES: Note[] = [{ id: "a1", title: "Ideas", folder: "", content: "", created: 0, updated: 0 }];

describe("the callout header", () => {
  it("reads the type, the fold marker and the title", () => {
    expect(parseCalloutHeader("[!warning] Careful")).toEqual({ type: "warning", kind: "warning", fold: null, title: "Careful" });
    expect(parseCalloutHeader("[!note]- Closed")).toMatchObject({ fold: "-", title: "Closed" });
    expect(parseCalloutHeader("[!tip]+ Open")).toMatchObject({ fold: "+", title: "Open" });
  });

  it("names the callout after its type when no title is written", () => {
    expect(parseCalloutHeader("[!success]")?.title).toBe("Success");
    expect(parseCalloutHeader("[!bug]   ")?.title).toBe("Bug");
  });

  it("resolves Obsidian's aliases onto the type that has the colours", () => {
    expect(calloutKind("hint")).toBe("tip");
    expect(calloutKind("caution")).toBe("warning");
    expect(calloutKind("attention")).toBe("warning");
    expect(calloutKind("error")).toBe("danger");
    expect(calloutKind("check")).toBe("success");
    expect(calloutKind("done")).toBe("success");
    expect(calloutKind("help")).toBe("question");
    expect(calloutKind("faq")).toBe("question");
    expect(calloutKind("cite")).toBe("quote");
    expect(calloutKind("fail")).toBe("failure");
    expect(isKnownCallout("hint")).toBe(true);
  });

  it("keeps a type this build has never seen, and says it is not one it knows", () => {
    expect(parseCalloutHeader("[!recipe] Dinner")).toMatchObject({ kind: "recipe", title: "Dinner" });
    expect(isKnownCallout("recipe")).toBe(false);
  });

  it("is not a callout header when there is no bracketed type", () => {
    expect(parseCalloutHeader("just a quote")).toBeNull();
    expect(parseCalloutHeader("[!] nothing")).toBeNull();
    expect(parseCalloutHeader("text [!note] later")).toBeNull();
  });

  it("ships the fourteen types Obsidian documents, each with a default title", () => {
    expect([...CALLOUT_TYPES]).toEqual([
      "note", "tip", "info", "warning", "danger", "success", "question",
      "quote", "example", "bug", "abstract", "todo", "failure",
    ]);
    for (const type of CALLOUT_TYPES) expect(CALLOUT_TITLES[type]).toBeTruthy();
  });
});

describe("the callout box", () => {
  it("is a plain box with a title when it does not fold", () => {
    const html = renderCallout({ type: "note", kind: "note", fold: null, title: "T" }, "<p>b</p>");
    expect(html).toContain('class="callout callout-note"');
    expect(html).toContain('class="callout-title">T<');
    expect(html).toContain('class="callout-body"><p>b</p>');
    expect(html).not.toContain("<details");
  });

  it("is a details element when it folds, open for `+` and closed for `-`", () => {
    const closed = renderCallout({ type: "note", kind: "note", fold: "-", title: "T" }, "");
    expect(closed).toContain("<details");
    expect(closed).toContain("<summary");
    expect(closed).not.toContain(" open");
    expect(renderCallout({ type: "note", kind: "note", fold: "+", title: "T" }, "")).toContain(" open>");
  });

  it("escapes the title", () => {
    const html = renderCallout({ type: "note", kind: "note", fold: null, title: "<img src=x onerror=alert(1)>" }, "");
    expect(html).not.toContain("<img");
    expect(html).toContain("&lt;img");
  });
});

describe("renderMarkdown: a callout in a note", () => {
  it("draws the marker as a box instead of leaving it as text", () => {
    const html = renderMarkdown("> [!note] Title\n> body\n", NOTES);
    expect(html).not.toContain("[!note]");
    expect(html).toContain('class="callout callout-note"');
    expect(html).toContain("Title");
    expect(html).toContain("<p>body</p>");
  });

  it("parses the body as markdown, so a list or a fence inside one works", () => {
    const html = renderMarkdown("> [!tip] T\n> - one\n> - two\n>\n> ```js\n> code();\n> ```\n", NOTES);
    expect(html).toContain("<li>one</li>");
    expect(html).toContain('class="language-js"');
  });

  it("holds another callout", () => {
    const html = renderMarkdown("> [!tip] Outer\n> > [!danger] Inner\n> > careful\n", NOTES);
    expect(html).toContain("callout-tip");
    expect(html).toContain("callout-danger");
    expect(html).toContain("careful");
  });

  it("ends where the run of quoted lines ends, and leaves the rest of the note alone", () => {
    const html = renderMarkdown("> [!note] T\n> in\n\nafter the callout\n", NOTES);
    expect(html).toContain("in");
    expect(html).toContain("after the callout");
    expect(html.indexOf("after the callout")).toBeGreaterThan(html.indexOf("callout-body"));
  });

  it("leaves a `> [!note]` inside a fenced block as code", () => {
    const html = renderMarkdown("```md\n> [!note] not a callout\n```\n", NOTES);
    expect(html).not.toContain('class="callout');
    expect(html).toContain("[!note] not a callout");
  });

  it("still draws an ordinary blockquote as a blockquote", () => {
    const html = renderMarkdown("> just a quote\n", NOTES);
    expect(html).toContain("<blockquote>");
    expect(html).not.toContain("callout");
  });

  it("gives every type its own class", () => {
    for (const type of CALLOUT_TYPES) {
      const html = renderMarkdown(`> [!${type}] x\n`, NOTES);
      expect(html).toContain(`callout-${type}`);
    }
  });
});
