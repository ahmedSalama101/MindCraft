import { describe, expect, it } from "vitest";
import {
  ANSWER_LIMITS,
  approxTokens,
  planAnswer,
  planForNotes,
  providerName,
  sentLine,
  sourceState,
  validateCitations,
  type Source,
} from "./answer";
import { passagesFor } from "./retrieval";
import type { AIConfig } from "./ai";
import type { Note } from "./notes";

const mk = (over: Partial<Note> = {}): Note => ({ id: "a1", title: "Ideas", folder: "", content: "", created: 1, updated: 1, ...over });

const cfg = (over: Partial<AIConfig> = {}): AIConfig => ({ provider: "gemini", apiKey: "k", baseUrl: "https://generativelanguage.googleapis.com/v1beta", model: "m", remember: true, ...over });

const source = (over: Partial<Source> = {}): Source => ({ noteId: "n1", title: "Note", headingPath: [], quote: "q", chars: 10, updatedAtAnswer: 5, ...over });

describe("planning an answer", () => {
  it("sends numbered sources, the question last, and never more than the caps", () => {
    const notes = Array.from({ length: 9 }, (_, i) => mk({ id: `n${i}`, title: `Budget ${i}`, content: `# Budget ${i}\n\n` + "budget line. ".repeat(60) }));
    const plan = planAnswer(notes, "budget");
    expect(plan.sources).toHaveLength(ANSWER_LIMITS.maxNotes);
    expect(plan.chars).toBeLessThanOrEqual(ANSWER_LIMITS.maxInjectedChars);
    for (const s of plan.sources) expect(s.chars).toBeLessThanOrEqual(ANSWER_LIMITS.maxNoteChars);
    expect(plan.prompt).toContain('<source id="1" title="');
    expect(plan.prompt.trimEnd().endsWith("QUESTION: budget")).toBe(true);
    // Every note that is claimed as a source is in the prompt, and the numbers run in order.
    plan.sources.forEach((s, i) => expect(plan.prompt).toContain(`<source id="${i + 1}"`));
  });

  it("sends nothing when nothing matches", () => {
    const plan = planAnswer([mk({ title: "Garden", content: "tomatoes" })], "quantum chromodynamics");
    expect(plan.sources).toEqual([]);
    expect(plan.prompt).toBe("");
    expect(plan.chars).toBe(0);
  });

  it("drops a note whole rather than send half a passage that does not fit the budget", () => {
    const big = mk({ id: "big", title: "Budget big", content: "budget\n\n" + "word ".repeat(400) });
    const small = mk({ id: "small", title: "Budget small", content: "budget line" });
    const plan = planAnswer([big, small], "budget");
    expect(plan.chars).toBeLessThanOrEqual(ANSWER_LIMITS.maxInjectedChars);
    for (const s of plan.sources) {
      expect(s.chars).toBeGreaterThan(0);
      expect(s.chars).toBeLessThanOrEqual(ANSWER_LIMITS.maxNoteChars);
    }
  });

  it("carries the passage's heading path into the source row", () => {
    const note = mk({ id: "p", title: "Project", content: "# Project\n\n## Budget\n\nThe budget for the year is set in March.\n" });
    const plan = planAnswer([note], "budget");
    expect(plan.sources[0].headingPath).toEqual(["Project", "Budget"]);
    expect(plan.sources[0].quote).toContain("budget for the year");
  });

  it("quotes the passage without repeating the heading the row already names", () => {
    const note = mk({ id: "p", title: "Project", content: "# Project\n\n## Budget\n\nThe budget for the year is set in March.\n" });
    const [row] = planAnswer([note], "budget").sources;
    expect(row.headingPath).toEqual(["Project", "Budget"]);
    expect(row.quote.startsWith("The budget for the year")).toBe(true);
  });

  it("still quotes the heading when the heading is all the note holds", () => {
    const note = mk({ id: "h", title: "Plan", content: "# Plan\n\n## Budget\n" });
    const [row] = planAnswer([note], "budget").sources;
    expect(row.quote).toBe("## Budget");
  });

  it("plans over the notes the person chose, with no query match required", () => {
    const notes = [mk({ id: "a", title: "A", content: "# A\n\nalpha" }), mk({ id: "b", title: "B", content: "# B\n\nbeta" })];
    const plan = planForNotes(notes, "something else entirely");
    expect(plan.sources.map((s) => s.noteId)).toEqual(["a", "b"]);
    expect(plan.prompt).toContain("alpha");
  });
});

describe("passages", () => {
  it("cuts on block boundaries, never inside a word, and keeps the heading it sits under", () => {
    const content = "# Project\n\n## Budget\n\nThe budget for the year is set in March, after the review.\n\n## Other\n\nUnrelated words.\n";
    const [first] = passagesFor(mk({ content }), "budget review");
    expect(first.text).toContain("budget for the year");
    expect(content.slice(first.start, first.end)).toBe(first.text);
    expect(first.start === 0 || content[first.start - 1] === "\n").toBe(true);
    expect(first.headingPath).toEqual(["Project", "Budget"]);
  });

  it("respects the per-passage and per-note caps", () => {
    const content = Array.from({ length: 12 }, (_, i) => `## Part ${i}\n\n` + "budget words here. ".repeat(40)).join("\n\n");
    const passages = passagesFor(mk({ content }), "budget", { windowChars: 900, noteChars: 1200, windows: 2 });
    expect(passages.length).toBeGreaterThan(0);
    expect(passages.length).toBeLessThanOrEqual(2);
    for (const p of passages) expect(p.text.length).toBeLessThanOrEqual(900);
    expect(passages.reduce((n, p) => n + p.text.length, 0)).toBeLessThanOrEqual(1200);
  });

  it("still offers the beginning of a note when no word of the question is in it", () => {
    const passages = passagesFor(mk({ content: "# Title\n\nFirst paragraph.\n\nSecond.\n" }), "nothing matches this");
    expect(passages).toHaveLength(1);
    expect(passages[0].text).toContain("Title");
  });

  it("returns nothing for an empty note", () => {
    expect(passagesFor(mk({ content: "   \n\n" }), "budget")).toEqual([]);
  });
});

describe("citations", () => {
  it("keeps the numbers that name a source and counts them once", () => {
    const check = validateCitations("Set in March [1]. Also [2] and [1] again.", 2);
    expect(check.cited).toEqual([1, 2]);
    expect(check.unknown).toEqual([]);
    expect(check.grounded).toBe(true);
    expect(check.text).toContain("[1]");
  });

  it("removes a citation that names no source, and says it did", () => {
    const check = validateCitations("A claim [1] and another [7].", 2);
    expect(check.unknown).toEqual([7]);
    expect(check.text).toBe("A claim [1] and another .");
    expect(check.grounded).toBe(true);
  });

  it("marks an answer with no citations as not grounded instead of hiding it", () => {
    const check = validateCitations("I think it was March.", 2);
    expect(check.grounded).toBe(false);
    expect(check.text).toBe("I think it was March.");
  });

  it("leaves brackets that are not citations alone", () => {
    const check = validateCitations("In [2024] the plan changed [draft].", 2);
    expect(check.text).toBe("In [2024] the plan changed [draft].");
    expect(check.unknown).toEqual([]);
  });
});

describe("the line under the answer", () => {
  it("names the provider the notes actually went to", () => {
    expect(providerName(cfg())).toBe("Google Gemini");
    expect(providerName(cfg({ provider: "openai", baseUrl: "https://api.openai.com/v1" }))).toBe("OpenAI");
    expect(providerName(cfg({ provider: "openai", baseUrl: "https://openrouter.ai/api/v1" }))).toBe("OpenRouter");
    // An endpoint nobody has heard of is named by its host, not by the vendor whose shape it copies.
    expect(providerName(cfg({ provider: "openai", baseUrl: "https://llm.internal.example/v1" }))).toBe("llm.internal.example");
    expect(providerName(cfg({ provider: "openai", baseUrl: "not a url" }))).toBe("the model provider");
  });

  it("says how many notes, how much text, and where", () => {
    expect(sentLine(1, 900, "OpenAI")).toBe("Sent 1 note, ~225 tokens, to OpenAI");
    expect(sentLine(4, 4800, "Google Gemini")).toBe("Sent 4 notes, ~1.2k tokens, to Google Gemini");
    expect(approxTokens(0)).toBe(1);
  });
});

describe("whether a source still says what it said", () => {
  const note = (over: Partial<Note> = {}) => mk({ id: "n1", updated: 5, ...over });

  it("is unchanged when the note has not moved", () => {
    expect(sourceState(source(), [note()])).toBe("ok");
  });

  it("is changed when the note was edited after the answer", () => {
    expect(sourceState(source(), [note({ updated: 6 })])).toBe("changed");
  });

  it("is in the trash when the note moved there, not gone", () => {
    expect(sourceState(source(), [note({ deletedAt: 9 })])).toBe("trashed");
  });

  it("is gone when the note no longer exists", () => {
    expect(sourceState(source(), [])).toBe("gone");
  });
});
