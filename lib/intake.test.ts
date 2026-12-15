import { describe, expect, it } from "vitest";
import { readIntake } from "./intake";
import { NOTE_CONTENT_LIMIT } from "./limits";

/** What another app hands the app when someone shares into it, and what a launcher shortcut asks for.
 *  The manifest's share_target and shortcuts both arrive as a query string, so this is the one place the
 *  shape is decided and the one place worth testing without a browser. */
describe("a share into the app", () => {
  it("keeps the title, the text and the link", () => {
    const intake = readIntake("?title=Hello&text=The+body&url=https%3A%2F%2Fexample.com%2Fx");
    expect(intake).toEqual({ kind: "note", title: "Hello", content: "The body\n\nhttps://example.com/x" });
  });

  it("takes the title from the first line when the sharing app sends none", () => {
    const intake = readIntake("?text=Groceries+for+Friday%0Amilk%0Aeggs");
    expect(intake).toEqual({ kind: "note", title: "Groceries for Friday", content: "Groceries for Friday\nmilk\neggs" });
  });

  it("names a link-only share after the site it came from", () => {
    const intake = readIntake("?url=https%3A%2F%2Fexample.com%2Fsome%2Fpage%3Fq%3D1");
    expect(intake).toEqual({ kind: "note", title: "example.com", content: "https://example.com/some/page?q=1" });
  });

  it("does not repeat a link the text already carries", () => {
    const intake = readIntake("?text=Read+this+https%3A%2F%2Fexample.com%2Fa&url=https%3A%2F%2Fexample.com%2Fa");
    expect(intake).toEqual({ kind: "note", title: "Read this https://example.com/a", content: "Read this https://example.com/a" });
  });

  it("cuts a long first line down to a title that fits a row", () => {
    const long = "a".repeat(200);
    const intake = readIntake(`?text=${long}`);
    if (intake?.kind !== "note") throw new Error("expected a note");
    expect(intake.title.length).toBe(80);
    expect(intake.content).toBe(long);
  });

  it("keeps the title on one line when the sharing app sends a line break", () => {
    // A title is one row in a list and one link target. "a\nb" must not become a two-line name.
    const intake = readIntake("?title=a%0Ab&text=body");
    expect(intake).toEqual({ kind: "note", title: "a b", content: "body" });
  });

  it("drops the link whole rather than cutting it in half when the note is full", () => {
    // Half a URL looks like a link and leads nowhere. The text is what the person sent; the link is the part
    // that is worth losing whole.
    const body = "y".repeat(NOTE_CONTENT_LIMIT - 10);
    const url = "https://example.com/a-very-long-path";
    const intake = readIntake(`?text=${body}&url=${encodeURIComponent(url)}`);
    if (intake?.kind !== "note") throw new Error("expected a note");
    expect(intake.content).toBe(body);
    expect(intake.content).not.toContain("https://");
  });

  it("cuts the shared text at the note's own limit", () => {
    // A share can be a whole article. The limit is the note's (lib/limits.ts), not a second rule, and the
    // doc says anything past it is dropped.
    const huge = "x".repeat(NOTE_CONTENT_LIMIT + 500);
    const intake = readIntake(`?text=${huge}`);
    if (intake?.kind !== "note") throw new Error("expected a note");
    expect(intake.content.length).toBe(NOTE_CONTENT_LIMIT);
  });

  it("ignores blank parameters instead of making an empty note", () => {
    expect(readIntake("?title=%20%20&text=%0A")).toBeNull();
    expect(readIntake("")).toBeNull();
  });
});

describe("a launcher shortcut", () => {
  it("asks for a new note", () => {
    expect(readIntake("?action=new")).toEqual({ kind: "action", action: "new" });
  });

  it("asks for the palette, which is where search lives", () => {
    expect(readIntake("?action=search")).toEqual({ kind: "action", action: "search" });
  });

  it("leaves an unknown action alone rather than guessing", () => {
    expect(readIntake("?action=delete-everything")).toBeNull();
  });

  it("leaves the app's own debug flags alone", () => {
    expect(readIntake("?debug=1")).toBeNull();
  });
});
