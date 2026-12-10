import { describe, expect, it } from "vitest";
import { chosenHue, migrateWelcomeColour, noteColor, noteHue, noteHueFrom, withNoteColour } from "./note-colour";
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
