import { describe, expect, it } from "vitest";
import { linkTargets, renameLinks, scanLinks } from "./links";
import { renderMarkdown } from "./markdown";
import type { Note } from "./notes";

const link = (over: Partial<Note> = {}): Note => ({ id: "a1", title: "Ideas", folder: "", content: "", created: 1, updated: 1, ...over });

/** What the reader sees, according to the renderer. The link set has to agree with this. */
function renderedLinks(content: string) {
  const html = renderMarkdown(content, [link({ title: "Target" })]);
  return Array.from(new DOMParser().parseFromString(html, "text/html").querySelectorAll("[data-wiki]")).map(
    (el) => el.getAttribute("data-wiki") || "",
  );
}

describe("a link inside something that is not prose", () => {
  const cases: [string, string][] = [
    ["a code span", "text `[[Target]]` more"],
    ["a fenced block", "text\n\n```\n[[Target]]\n```\n\nmore"],
    ["a tilde fenced block", "text\n\n~~~\n[[Target]]\n~~~\n\nmore"],
    ["an indented block", "text\n\n    [[Target]]\n\nmore"],
    ["escaped brackets", "text \\[\\[Target\\]\\] more"],
    ["an HTML comment", "text <!-- [[Target]] --> more"],
    // measured by the tester: inside a list item the code column moves with the marker, so eight spaces
    // after "1.  " is code while six is prose
    ["an indented block inside a list item", "1.  step one\n\n        [[Target]]\n"],
  ];

  for (const [where, content] of cases) {
    it(`is not a link when it sits in ${where}`, () => {
      expect(linkTargets(content)).toEqual([]);
      expect(renameLinks(content, "Target", "Renamed")).toBe(content);
      expect(renderedLinks(content)).toEqual([]);
    });
  }

  it("still finds the link outside the code and not the one inside it, on one line", () => {
    const content = "see [[Target]] and `[[Target]]` too";
    expect(linkTargets(content)).toEqual(["Target"]);
    expect(renameLinks(content, "Target", "Renamed")).toBe("see [[Renamed]] and `[[Target]]` too");
    expect(renderedLinks(content)).toEqual(["Target"]);
  });

  it("keeps a target that looks like code as one link", () => {
    const content = "see [[the `code` note]] and `[[not this]]`";
    expect(linkTargets(content)).toEqual(["the `code` note"]);
    expect(renameLinks(content, "the `code` note", "Plain")).toBe("see [[Plain]] and `[[not this]]`");
    expect(renderedLinks(content)).toEqual(["the `code` note"]);
  });
});

describe("a link written with an escaped pipe in prose", () => {
  it("points at the note before the pipe, the same as in a table cell", () => {
    const content = "see [[Target\\|shown]] here";
    const [found] = scanLinks(content);
    expect(found.target).toBe("Target");
    expect(found.alias).toBe("shown");
    expect(found.separator).toBe("\\|");
    expect(linkTargets(content)).toEqual(["Target"]);
    expect(renderedLinks(content)).toEqual(["Target"]);
    expect(renameLinks(content, "Target", "Renamed")).toBe("see [[Renamed\\|shown]] here");
    expect(renderedLinks(renameLinks(content, "Target", "Renamed"))).toEqual(["Renamed"]);
  });
});

describe("an indented block next to a list", () => {
  it("is prose at six spaces after a two-character marker", () => {
    const content = "1.  step one\n\n      [[Target]]\n";
    expect(linkTargets(content)).toEqual(["Target"]);
    expect(renderedLinks(content)).toEqual(["Target"]);
  });

  it("is prose at four spaces after a dash marker", () => {
    const content = "- item\n\n    [[Target]]\n";
    expect(linkTargets(content)).toEqual(["Target"]);
    expect(renderedLinks(content)).toEqual(["Target"]);
  });

  it("is code at eight spaces after a two-character marker, and a rename leaves it alone", () => {
    const content = "1.  step one\n\n        [[Target]]\n";
    expect(linkTargets(content)).toEqual([]);
    expect(renderedLinks(content)).toEqual([]);
    expect(renameLinks(content, "Target", "Renamed")).toBe(content);
  });
});

describe("a link in a table cell", () => {
  it("is rewritten through its escaped pipe and still points at the renamed note", () => {
    const content = "| note |\n| --- |\n| [[Target\\|the target]] |\n";
    const [found] = scanLinks(content);
    expect(found.target).toBe("Target");
    expect(found.alias).toBe("the target");
    expect(found.separator).toBe("\\|");
    const after = renameLinks(content, "Target", "Renamed");
    expect(after).toBe("| note |\n| --- |\n| [[Renamed\\|the target]] |\n");
    expect(linkTargets(after)).toEqual(["Renamed"]);
    expect(renderedLinks(after)).toEqual(["Renamed"]);
  });
});

describe("rewriting a link", () => {
  it("keeps the alias and the heading and touches nothing else", () => {
    const content = "intro\n\nsee [[Target#Part|the part]] and [[Other]].\n\n```\n[[Target]]\n```\n";
    expect(renameLinks(content, "target", "Renamed")).toBe(
      "intro\n\nsee [[Renamed#Part|the part]] and [[Other]].\n\n```\n[[Target]]\n```\n",
    );
  });

  it("does not touch a note that only mentions the title as text", () => {
    const content = "Target is mentioned here without brackets.";
    expect(renameLinks(content, "Target", "Renamed")).toBe(content);
  });

  it("rewrites every visible link to the note and leaves the rest byte for byte", () => {
    const content = "[[Target]] and [[Target|alias]] and [[Targets]]";
    expect(renameLinks(content, "Target", "New")).toBe("[[New]] and [[New|alias]] and [[Targets]]");
  });
});

describe("the renderer and the link set agree", () => {
  it("on a document that mixes every case", () => {
    const content = [
      "A [[Target]] link, and a `[[Target]]` in code.",
      "",
      "```",
      "[[Target]]",
      "```",
      "",
      "    [[Target]]",
      "",
      "\\[\\[Target\\]\\] and <!-- [[Target]] -->",
      "",
      "| a | b |",
      "| --- | --- |",
      "| [[Target\\|shown]] | plain |",
      "",
      "a prose [[Target\\|shown]] link, and a list-relative code block:",
      "",
      "1.  step one",
      "",
      "        [[Target]]",
    ].join("\n");
    expect(linkTargets(content)).toEqual(["Target", "Target", "Target"]);
    expect(renderedLinks(content)).toEqual(["Target", "Target", "Target"]);
  });
});

describe("an embed is a link with a ! in front", () => {
  it("is one link whose raw and start include the !", () => {
    const [l] = scanLinks("![[A]]");
    expect(l).toMatchObject({ target: "A", embed: true, raw: "![[A]]", start: 0, end: 6 });
  });

  it("leaves a plain link with embed false", () => {
    expect(scanLinks("[[A]]")[0]).toMatchObject({ embed: false, raw: "[[A]]", start: 0 });
  });

  it("keeps the heading and the alias, and puts start on the !", () => {
    const [l] = scanLinks("see ![[A#Part|shown]] now");
    expect(l).toMatchObject({ target: "A", heading: "Part", alias: "shown", embed: true, start: 4, raw: "![[A#Part|shown]]" });
  });

  it("is not a link where a plain link would not be one either", () => {
    expect(scanLinks("```\n![[A]]\n```")).toEqual([]);
    expect(scanLinks("<!-- ![[A]] -->")).toEqual([]);
    // An escaped ! is literal text, so what follows is an ordinary link, not an embed.
    expect(scanLinks("\\![[A]]")[0]).toMatchObject({ embed: false, raw: "[[A]]" });
  });

  it("counts as a target for backlinks, the graph and the outbound list", () => {
    expect(linkTargets("![[A]] and [[B]]")).toEqual(["A", "B"]);
  });
});

describe("renaming a note that is embedded somewhere", () => {
  // The plan calls this the likeliest bug in the feature: without the prefix the rename silently turns
  // every embed of the note into a plain link, and nothing else in the app would report it.
  it("keeps the ! on an embed", () => {
    expect(renameLinks("![[Old]]", "Old", "New")).toBe("![[New]]");
  });

  it("keeps the ! with the heading and the alias", () => {
    expect(renameLinks("![[Old#Part|shown]]", "Old", "New")).toBe("![[New#Part|shown]]");
  });

  it("rewrites an embed and a plain link to the same note in one pass", () => {
    expect(renameLinks("![[Old]] then [[Old]] then [[Old|alias]]", "Old", "New")).toBe("![[New]] then [[New]] then [[New|alias]]");
  });

  it("leaves an embed of another note alone", () => {
    expect(renameLinks("![[Older]]", "Old", "New")).toBe("![[Older]]");
  });
});
