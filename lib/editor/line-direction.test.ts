/** The rule that decides which way a line reads. It has to agree with what CSS does for `plaintext`, because
 *  the line is drawn by CSS and the caret is moved by CodeMirror, and the two only stay together if they are
 *  given the same answer. */
import { describe, expect, it } from "vitest";
import { lineDirection } from "./line-direction";

describe("lineDirection", () => {
  it("reads a line of Arabic or Hebrew right to left", () => {
    expect(lineDirection("ملاحظات المشروع")).toBe("rtl");
    expect(lineDirection("שלום עולם")).toBe("rtl");
  });

  it("reads a line of English or other left-to-right letters left to right", () => {
    expect(lineDirection("This line is English.")).toBe("ltr");
    expect(lineDirection("Grüße, Ελλάδα, Россия")).toBe("ltr");
  });

  it("lets the first strong character decide, so an English word inside an Arabic line does not flip it", () => {
    expect(lineDirection("هذا سطر عربي فيه كلمة English في الوسط.")).toBe("rtl");
    expect(lineDirection("This line has كلمة inside it.")).toBe("ltr");
  });

  it("ignores digits, punctuation and spaces, which carry no direction of their own", () => {
    expect(lineDirection("2024 was the year of the rewrite.")).toBe("ltr");
    expect(lineDirection("2024 1999 7")).toBe("ltr");
    expect(lineDirection("«—» …")).toBe("ltr");
    // Arabic-Indic digits are numbers, not letters: a line of them does not become right-to-left.
    expect(lineDirection("٢٠٢٤ ١٩٩٩")).toBe("ltr");
  });

  it("reads a bullet or a quote holding Arabic right to left, marker and all", () => {
    expect(lineDirection("- عنصر في قائمة عربية")).toBe("rtl");
    expect(lineDirection("> اقتباس بالعربية")).toBe("rtl");
    expect(lineDirection("1. خطوة أولى")).toBe("rtl");
  });

  it("gives an empty line the app's base direction", () => {
    expect(lineDirection("")).toBe("ltr");
  });
});
