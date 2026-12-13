import { describe, expect, it } from "vitest";
import type { Note } from "./notes";
import { TRANSLATE_LIMITS, scriptOf, targetFor, translationRefusal, translationRequest, translationSystem } from "./translate";

const mk = (over: Partial<Note>): Note => ({ id: "a1", title: "A note", folder: "", content: "", created: 0, updated: 0, ...over });

describe("the language a note is written in", () => {
  it("counts the letters in each script and picks the one there is more of", () => {
    expect(scriptOf("hello there")).toEqual({ arabic: 0, latin: 10, dominant: "en" });
    expect(scriptOf("مرحبا بالعالم").dominant).toBe("ar");
    expect(scriptOf("مخطط a").dominant).toBe("ar");
    expect(scriptOf("a plan مخطط").dominant).toBe("en");
    expect(scriptOf("123 456 !!!")).toEqual({ arabic: 0, latin: 0, dominant: null });
  });

  it("reads an Arabic note as Arabic even with one English word in it", () => {
    expect(scriptOf("مشروع جديد اسمه MindCraft").dominant).toBe("ar");
  });
});

describe("which way a note translates", () => {
  it("offers the other language", () => {
    expect(targetFor(mk({ content: "# Groceries\n\nbuy milk" }))).toBe("ar");
    expect(targetFor(mk({ content: "# مشتريات\n\nأشتري اللبن" }))).toBe("en");
  });

  it("has nothing to offer for a note with no words in either language", () => {
    expect(targetFor(mk({ content: "" }))).toBeNull();
    expect(targetFor(mk({ content: "```js\nconst x = 1;\n```" }))).toBeNull();
    expect(targetFor(mk({ content: "![](photo.png)\n\n1. 2. 3." }))).toBeNull();
  });
});

describe("the request a translation carries", () => {
  it("names the target language and carries the note's visible text", () => {
    const note = mk({ title: "Groceries", content: "---\ntags: food\n---\n\n# Groceries\n\n- milk\n\n%%secret%%\n" });
    const request = translationRequest(note, "ar");
    expect(request).toContain("Arabic");
    expect(request).toContain("- milk");
    expect(request).not.toContain("secret");
    expect(request).not.toContain("tags: food");
  });

  it("caps the text it carries", () => {
    const note = mk({ content: "word ".repeat(TRANSLATE_LIMITS.maxChars) });
    expect(translationRequest(note, "en").length).toBeLessThan(TRANSLATE_LIMITS.maxChars + 300);
  });

  it("tells the model what must not be translated", () => {
    const system = translationSystem("ar");
    for (const keep of ["code blocks", "[[wiki links]]", "#tags", "URLs"]) expect(system).toContain(keep);
    expect(system).toContain("Arabic");
  });
});

describe("a note too long to translate", () => {
  it("is refused with a number rather than translated in part", () => {
    const long = mk({ content: "x".repeat(14000) });
    const refusal = translationRefusal(long);
    expect(refusal).toContain("14,000");
    expect(refusal).toContain("12,000");
    expect(refusal).toContain("not translated in part");
  });

  it("says nothing about a note that fits", () => {
    expect(translationRefusal(mk({ content: "الاجتماع يوم الأحد في الساعة العاشرة." }))).toBeNull();
  });
});
