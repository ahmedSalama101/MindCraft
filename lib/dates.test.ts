import { afterEach, describe, expect, it, vi } from "vitest";
import { formatDay, formatDayTime, uiLocale } from "./dates";

const setLang = (lang: string) => { document.documentElement.lang = lang; };

afterEach(() => setLang("en"));

describe("the formatters behind a date", () => {
  it("builds one formatter per locale and shape, not one per date", () => {
    // A date is written on every render of the note's bar, so constructing a formatter each time put an
    // Intl locale lookup on the keystroke path. The count is what proves the cache: twelve dates, two
    // formatters (a day this year, and a day in another year), plus one for a day and a time.
    setLang("fr");
    const built: string[] = [];
    const Real = Intl.DateTimeFormat;
    class Counting extends Real {
      constructor(locale?: string | string[], options?: Intl.DateTimeFormatOptions) {
        super(locale as string, options);
        built.push(`${String(locale)}|${JSON.stringify(options)}`);
      }
    }
    const spy = vi.spyOn(Intl, "DateTimeFormat").mockImplementation(Counting as unknown as typeof Intl.DateTimeFormat);
    try {
      for (let i = 0; i < 6; i++) {
        formatDay(new Date(2026, 5, 10 + i), new Date(2026, 6, 1));
        formatDay(new Date(2024, 5, 10 + i), new Date(2026, 6, 1));
      }
      formatDayTime(new Date(2026, 5, 10, 9, 30));
    } finally {
      spy.mockRestore();
    }
    expect(new Set(built).size, `built: ${built.join(", ")}`).toBe(3);
  });
});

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
