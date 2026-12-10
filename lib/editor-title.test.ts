import { describe, expect, it } from "vitest";
import { titleFromFirstHeading } from "@/components/Editor";

/**
 * A new note cannot be titled from the header: the header's title field is hidden while the body's first
 * line is the note's own title line, so the heading is the only place the name can be typed. These cases
 * hold the rule that typing there renames the note, and the cases where it must not.
 *
 * The first argument is what the editor remembers when the note opens: whether that heading was the title
 * line. It cannot be recomputed per keystroke, because the first character typed into the heading is
 * exactly what stops it matching the old name.
 */
describe("the note's name follows its title heading", () => {
  it("takes the name a new note is given in its first heading", () => {
    expect(titleFromFirstHeading(true, "# خطة الإطلاق\n\n", "Untitled")).toBe("خطة الإطلاق");
  });

  it("renames from a heading that ends the note, with no line ending after it", () => {
    // A note that is only its heading: the first thing someone types after "Untitled".
    expect(titleFromFirstHeading(true, "# Reading list 2027", "Reading list")).toBe("Reading list 2027");
    expect(titleFromFirstHeading(true, "#   خطة الإطلاق  ", "Untitled")).toBe("خطة الإطلاق");
  });

  it("follows a change to an existing note's heading", () => {
    expect(titleFromFirstHeading(true, "# Reading list 2027\n\n- one\n", "Reading list")).toBe("Reading list 2027");
  });

  it("keeps working once the heading no longer matches the old name", () => {
    // The state after the first keystroke: the heading is already half-typed, so nothing here matches the
    // note's stored name any more. The remembered flag is what carries the rule past that character.
    expect(titleFromFirstHeading(true, "# خ\n\n", "Ideas")).toBe("خ");
  });

  it("says nothing when the heading still says the same name", () => {
    expect(titleFromFirstHeading(true, "# Reading list\n\n- one\n", "Reading list")).toBeNull();
  });

  it("says nothing when the header owns the title", () => {
    expect(titleFromFirstHeading(false, "# Something else\n\n", "Reading list")).toBeNull();
  });

  it("does not take a heading further down the note", () => {
    expect(titleFromFirstHeading(true, "Just text.\n\n## Methods\n", "Reading list")).toBeNull();
  });

  it("keeps the name when the title heading is deleted", () => {
    expect(titleFromFirstHeading(true, "- one\n", "Reading list")).toBeNull();
  });

  it("trims the heading and ignores a byte-order mark in front of it", () => {
    expect(titleFromFirstHeading(true, "\uFEFF#   خطة  \n\n", "Untitled")).toBe("خطة");
  });

  it("ignores an empty heading, which is what a half-typed name looks like", () => {
    expect(titleFromFirstHeading(true, "#   \n\n", "Untitled")).toBeNull();
  });

  it("treats a name that differs only in case as the same name", () => {
    expect(titleFromFirstHeading(true, "# reading list\n\n", "Reading list")).toBeNull();
  });

  it("takes a heading whose spacing really changed, because that is a different string", () => {
    expect(titleFromFirstHeading(true, "# reading   list\n\n", "Reading list")).toBe("reading   list");
  });
});
