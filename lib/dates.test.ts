import { afterEach, describe, expect, it } from "vitest";
import { formatDay, formatDayTime, uiLocale } from "./dates";

const setLang = (lang: string) => { document.documentElement.lang = lang; };

afterEach(() => setLang("en"));

describe("a date on the page", () => {
  it("is written in the page's language, not the browser's", () => {
    setLang("ar");
    const s = formatDay(new Date(2026, 11, 6), new Date(2026, 11, 10));
    expect(s).not.toMatch(/Dec/);
    expect(s).toMatch(/[٠-٩0-9]/);
    setLang("en");
    expect(formatDay(new Date(2026, 11, 6), new Date(2026, 11, 10))).toMatch(/Dec/);
  });

  it("adds the year only when the day is not this year", () => {
    setLang("en");
    const now = new Date(2026, 11, 10);
    expect(formatDay(new Date(2026, 11, 6), now)).not.toMatch(/2026/);
    expect(formatDay(new Date(2024, 2, 6), now)).toMatch(/2024/);
  });

  it("falls back to the document language when it is set, and survives a bad date", () => {
    setLang("ar-EG");
    expect(uiLocale()).toBe("ar-EG");
    expect(formatDay("not a date")).toBe("");
    expect(formatDayTime("not a date")).toBe("");
  });
});
