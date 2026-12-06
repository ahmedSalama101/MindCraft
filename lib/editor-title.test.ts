import { describe, expect, it } from "vitest";
import { titleFromFirstHeading } from "@/components/Editor";
import type { Note } from "@/lib/notes";

/** A note shaped the way the app stores one: the title is the first heading. */
function note(title: string, content: string): Note {
  return { id: "n1", title, folder: "", content, created: 1, updated: 1 };
}

/**
 * A new note cannot be titled from the header: the header's title field is hidden while the body's first
 * line is the note's own title line, so the heading is the only place the name can be typed. These cases
 * hold the rule that typing there renames the note, and the cases where it must not.
 */
describe("the note's name follows its title heading", () => {
  it("takes the name a new note is given in its first heading", () => {
    const n = note("Untitled", "# Untitled\n\n");
    expect(titleFromFirstHeading("edit", n, "# خطة الإطلاق\n\n")).toBe("خطة الإطلاق");
  });

  it("follows a change to an existing note's heading", () => {
    const n = note("Reading list", "# Reading list\n\n- one\n- two\n");
    expect(titleFromFirstHeading("edit", n, "# Reading list 2027\n\n- one\n- two\n")).toBe("Reading list 2027");
  });

  it("says nothing when the heading still says the same name", () => {
    const n = note("Reading list", "# Reading list\n\n- one\n");
    expect(titleFromFirstHeading("edit", n, "# Reading list\n\n- one\n- two\n")).toBeNull();
  });

  it("says nothing in read mode, where the header always owns the title", () => {
    const n = note("Untitled", "# Untitled\n\n");
    expect(titleFromFirstHeading("read", n, "# Something else\n\n")).toBeNull();
  });

  it("says nothing when the header owns the title because the body has no title heading", () => {
    const n = note("Reading list", "No heading here, just text.\n");
    expect(titleFromFirstHeading("edit", n, "No heading here, just text.\n\n# A heading I added\n")).toBeNull();
  });

  it("does not take a heading further down the note", () => {
    const n = note("Reading list", "# Reading list\n\n- one\n");
    expect(titleFromFirstHeading("edit", n, "# Reading list\n\n- one\n\n## Methods\n")).toBeNull();
  });

  it("keeps the name when the title heading is deleted", () => {
    const n = note("Reading list", "# Reading list\n\n- one\n");
    expect(titleFromFirstHeading("edit", n, "- one\n")).toBeNull();
  });

  it("trims the heading and ignores a byte-order mark in front of it", () => {
    const n = note("Untitled", "# Untitled\n\n");
    expect(titleFromFirstHeading("edit", n, "\uFEFF#   خطة  \n\n")).toBe("خطة");
  });

  it("ignores an empty heading, which is what a half-typed name looks like", () => {
    const n = note("Untitled", "# Untitled\n\n");
    expect(titleFromFirstHeading("edit", n, "#   \n\n")).toBeNull();
  });

  it("does not rename when the first heading is not the title line", () => {
    const n = note("Reading list", "# Something else entirely\n\n");
    expect(titleFromFirstHeading("edit", n, "# Something else entirely, edited\n\n")).toBeNull();
  });
});
