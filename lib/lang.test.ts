import { describe, expect, it } from "vitest";
import { bridgeNote, bridgeTerms, languageOf, needsBridge, notebookScripts, scriptOf } from "./lang";

const note = (title: string, content: string) => ({ title, content });

describe("which script a question is in", () => {
  it("reads Arabic, English and a mix", () => {
    expect(scriptOf("ما هي ميزانية البقالة")).toBe("arabic");
    expect(scriptOf("what is the grocery budget")).toBe("latin");
    // The script most of the letters are in wins, so an English product name inside an Arabic question does
    // not turn it into an English question.
    expect(scriptOf("ميزانية Notion")).toBe("arabic");
    expect(scriptOf("grocery budget ميزانية")).toBe("latin");
    expect(scriptOf("؟! ١٢٣")).toBe("none");
  });
});

describe("the scripts a notebook is written in", () => {
  it("reports one script, or both when the notebook is mixed", () => {
    expect(notebookScripts([note("Budget", "the budget is set in March")])).toEqual(["latin"]);
    expect(notebookScripts([note("ميزانية", "ميزانية البقالة 4000 جنيه")])).toEqual(["arabic"]);
    expect(notebookScripts([note("Budget", "set in March"), note("ميزانية", "ميزانية البقالة")])).toEqual(["latin", "arabic"]);
  });
});

describe("when a question needs the bridge", () => {
  const arabic = ["arabic"] as const;
  const latin = ["latin"] as const;
  it("asks for one when the question is in a script the notebook does not use", () => {
    expect(needsBridge("ما هي ميزانية البقالة", latin)).toBe(true);
    expect(needsBridge("what is the grocery budget", arabic)).toBe(true);
  });
  it("does not ask when the question is already in the notebook's language", () => {
    expect(needsBridge("what is the grocery budget", latin)).toBe(false);
    expect(needsBridge("ما هي ميزانية البقالة", arabic)).toBe(false);
  });
  it("asks for a mixed notebook, where the words could be in either", () => {
    expect(needsBridge("ما هي ميزانية البقالة", ["latin", "arabic"])).toBe(true);
  });
  it("does not ask for a question with no words in it", () => {
    expect(needsBridge("؟!", latin)).toBe(false);
  });
});

describe("what the bridge produces", () => {
  it("keeps words and numbers, drops punctuation and duplicates", () => {
    expect(bridgeTerms("grocery, budget budget 4000 EGP.")).toEqual(["grocery", "budget", "4000", "EGP"]);
    expect(bridgeTerms("ميزانية البقالة، 4000")).toEqual(["ميزانية", "البقالة", "4000"]);
  });
  it("names the language it bridged into, and says so in a sentence a person can read", () => {
    expect(languageOf("arabic")).toBe("Arabic");
    expect(languageOf("latin")).toBe("English");
    expect(languageOf("other")).toBeNull();
    expect(bridgeNote("arabic", "latin")).toContain("English");
    expect(bridgeNote("latin", "arabic")).toContain("Arabic");
  });
});
