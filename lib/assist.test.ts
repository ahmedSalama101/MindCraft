import { describe, expect, it } from "vitest";
import { assistRefusal, seenOf, withAssistText } from "./assist";
import type { Note } from "./notes";

const mk = (over: Partial<Note> = {}): Note => ({ id: "a1", title: "Ideas", folder: "", content: "my own words", created: 1, updated: 5, ...over });

describe("an AI result is applied only to the note the person asked about", () => {
  it("refuses when the text changed after the request", () => {
    const asked = mk();
    const now = { ...asked, content: "my own words, plus what I typed", updated: 6 };
    expect(assistRefusal(now, seenOf(asked))).toMatch(/changed while the AI was working/);
  });

  it("refuses when only the updated time moved", () => {
    const asked = mk();
    expect(assistRefusal({ ...asked, updated: 9 }, seenOf(asked))).toMatch(/changed while the AI was working/);
  });

  it("allows the result when nothing moved", () => {
    const asked = mk();
    expect(assistRefusal(mk(), seenOf(asked))).toBeNull();
  });
});

describe("adding the AI result to a note", () => {
  it("keeps every word the person wrote, at the top and at the end", () => {
    expect(withAssistText("body text", "> summary\n\n", "top")).toBe("> summary\n\nbody text");
    expect(withAssistText("body text\n\n", "\n\n## Tasks\n- [ ] one\n", "end")).toBe("body text\n\n## Tasks\n- [ ] one\n");
  });

  it("never returns a note that dropped the original text", () => {
    const body = "one\ntwo\nthree";
    for (const where of ["top", "end"] as const) expect(withAssistText(body, "AI", where)).toContain("one\ntwo\nthree");
  });
});
