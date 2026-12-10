import { describe, expect, it } from "vitest";
import { wrapMark } from "./format";

describe("wrapping a selection in a mark", () => {
  it("wraps the selection and keeps it selected, without the marks", () => {
    const out = wrapMark("one two three", 4, 7, "**");
    expect(out.text).toBe("one **two** three");
    expect(out.text.slice(out.start, out.end)).toBe("two");
    expect(out.from).toBe(4);
    expect(out.to).toBe(7);
  });

  it("puts the caret between the marks when nothing is selected", () => {
    const out = wrapMark("one ", 4, 4, "*");
    expect(out.text).toBe("one **");
    expect(out.start).toBe(5);
    expect(out.end).toBe(5);
  });

  it("takes the marks off a selection that already has them", () => {
    const out = wrapMark("one **two** three", 6, 9, "**");
    expect(out.text).toBe("one two three");
    expect(out.start).toBe(4);
    expect(out.end).toBe(7);
  });

  it("wraps a selection that sits inside a longer run of the same character", () => {
    const out = wrapMark("**a** b", 2, 3, "*");
    expect(out.text).toBe("***a*** b");
    expect(out.text.slice(out.start, out.end)).toBe("a");
  });

  it("clamps a range that runs past the text", () => {
    const out = wrapMark("abc", 2, 99, "_");
    expect(out.text).toBe("ab_c_");
    expect(out.start).toBe(3);
    expect(out.end).toBe(4);
  });

  it("leaves Arabic text wrapped the same way, in its own order", () => {
    const out = wrapMark("ملاحظة عربية", 7, 12, "**");
    expect(out.text).toBe("ملاحظة **عربية**");
    expect(out.text.slice(out.start, out.end)).toBe("عربية");
  });
});
