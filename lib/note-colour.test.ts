import { describe, expect, it } from "vitest";
import { type ColourGroup, chosenHue, groupMatches, migrateWelcomeColour, noteColor, noteHue, noteHueFrom, tagColourVar, withNoteColour } from "./note-colour";
import type { Note } from "./notes";

const note = (content: string, folder = ""): Note => ({ id: "n1", title: "n1", folder, content, created: 0, updated: 0 });

describe("a note's colour", () => {
  it("is written into the note's own frontmatter and read back", () => {
    const written = withNoteColour("body\n", 205);
    expect(written).toContain("color: 205");
    expect(noteHueFrom(written)).toBe(205);
  });

  it("keeps the properties a note already had, in order", () => {
    const before = "---\ntags:\n  - work\ntitle: A note\n---\n\nbody\n";
    const after = withNoteColour(before, 42);
    expect(after).toContain("- work");
    expect(after).toContain("title: A note");
    expect(noteHueFrom(after)).toBe(42);
  });

  it("takes the colour out again without touching the rest", () => {
    const withColour = withNoteColour("---\ntags: work\n---\n\nbody\n", 96);
    const without = withNoteColour(withColour, null);
    expect(noteHueFrom(without)).toBeNull();
    expect(without).toContain("tags: work");
  });

  it("is the note's own, else its folder's, else nothing", () => {
    const hues = { Work: 12 };
    expect(noteColor(note(withNoteColour("x\n", 300), "Work"), hues)).toBe("hsl(300 62% 52%)");
    expect(noteColor(note("x\n", "Work"), hues)).toBe("hsl(12 62% 52%)");
    expect(noteColor(note("x\n", ""), hues)).toBeNull();
  });

  it("shows the inherited hue in the palette when the note has none of its own", () => {
    expect(chosenHue(note("x\n", "Work"), { Work: 12 })).toBe(12);
    expect(chosenHue(note("x\n", ""), { Work: 12 })).toBeNull();
  });

  it("does not read a colour out of a value that is not a hue", () => {
    expect(noteHueFrom("---\ncolor: red\n---\n\nbody\n")).toBeNull();
  });
});

const n = (over: Partial<Note>): Note => ({ id: "x", title: "x", folder: "", content: "", created: 0, updated: 0, ...over });

describe("the colour an old welcome note carried", () => {
  it("is taken out of that note, and out of no other", () => {
    const welcome = n({ id: "w1", title: "Welcome to MindCraft", content: "---\ncolor: 68\n---\n\n# Welcome to MindCraft\n\nmy own words" });
    const mine = n({ id: "m1", title: "My note", content: "---\ncolor: 120\n---\n\nsomething I wrote" });
    const out = migrateWelcomeColour([welcome, mine]);
    expect(noteHue(out[0])).toBeNull();
    expect(out[0].content).toContain("my own words");
    expect(noteHue(out[1])).toBe(120);
    expect(out[1].content).toBe(mine.content);
  });

  it("leaves the note untouched when it has no colour, and does not move its timestamp", () => {
    const plain = n({ id: "w2", title: "Welcome to MindCraft", content: "# Welcome to MindCraft\n\nhello" });
    expect(migrateWelcomeColour([plain])[0]).toBe(plain);
    const coloured = n({ id: "w3", title: "Welcome to MindCraft", content: "---\ncolor: 68\n---\n\nhi", updated: 1000 });
    expect(migrateWelcomeColour([coloured])[0].updated).toBe(1000);
  });
});

describe("colour groups", () => {
  const amber: ColourGroup = { kind: "tag", value: "work", hue: 40 };
  const teal: ColourGroup = { kind: "folder", value: "Projects", hue: 180 };

  it("colours a note by its tag, and by its folder and anything under it", () => {
    expect(noteColor(note("text #work here"), {}, [amber])).toBe("hsl(40 62% 52%)");
    expect(noteColor(note("body", "Projects"), {}, [teal])).toBe("hsl(180 62% 52%)");
    expect(noteColor(note("body", "Projects/MindCraft"), {}, [teal])).toBe("hsl(180 62% 52%)");
    // A folder rule does not reach a folder whose name merely starts with the same letters. Any folder has
    // a colour of its own (derived from its name), so the check is that it is not the rule's colour.
    expect(noteColor(note("body", "ProjectsX"), {}, [teal])).not.toBe("hsl(180 62% 52%)");
  });

  it("takes the first rule that matches, because the order is the rule", () => {
    const urgent: ColourGroup = { kind: "tag", value: "urgent", hue: 0 };
    expect(noteColor(note("#work #urgent"), {}, [amber, urgent])).toBe("hsl(40 62% 52%)");
    expect(noteColor(note("#work #urgent"), {}, [urgent, amber])).toBe("hsl(0 62% 52%)");
  });

  it("never beats a colour the person set on the note itself", () => {
    expect(noteColor(note("---\ncolor: 210\n---\n\n#work"), {}, [amber])).toBe("hsl(210 62% 52%)");
  });

  it("still falls back to the folder's own colour when no rule matches", () => {
    expect(noteColor(note("body", "Journal"), { Journal: 300 }, [amber])).toBe("hsl(300 62% 52%)");
  });

  it("matches a tag however it is written, and ignores an empty rule", () => {
    expect(groupMatches(note("#Work"), { kind: "tag", value: " #work ", hue: 1 })).toBe(true);
    expect(groupMatches(note("#work"), { kind: "tag", value: "  ", hue: 1 })).toBe(false);
  });
});

describe("where a node's colour comes from", () => {
  const note = (content: string, folder = "") => ({ id: "n", title: "n", folder, content, created: 1, updated: 1 });
  const hues = { Projects: 200 };

  it("defaults to the note's own colour, then its folder", () => {
    expect(noteColor(note("---\ncolor: 10\n---\n\nbody"), hues)).toContain("hsl(10");
    expect(noteColor(note("# body", "Projects"), hues)).toContain("hsl(200");
    expect(noteColor(note("# body"), hues)).toBeNull();
  });

  it("takes the folder's colour for every note in it when that is the choice", () => {
    expect(noteColor(note("---\ncolor: 10\n---\n\nbody", "Projects"), hues, [], "folder")).toContain("hsl(200");
  });

  it("takes the first tag's colour only when that is the choice", () => {
    const tagged = note("# body #finance");
    expect(noteColor(tagged, hues, [], "note"), "a tag is not the default").toBeNull();
    expect(noteColor(tagged, hues, [], "tag")).toContain("var(--tag-");
  });

  it("gives the same tag the same colour every time, and different tags a chance of a different one", () => {
    expect(noteColor(note("# body #finance"), hues, [], "tag")).toBe(noteColor(note("# body #finance"), hues, [], "tag"));
    const seen = new Set(["finance", "research", "meeting", "project", "idea", "travel"].map((t) => tagColourVar(t)));
    expect(seen.size, "six tags spread across the six hues").toBeGreaterThan(3);
  });
});
