// Dates are the one place where a locale leaks into the page: `toLocaleDateString(undefined, …)` asks the
// browser, not the page, so an Arabic note on a machine set to English said "Dec 6" while the folder beside
// it said مشاريع. The UI language is the document's, so that is the locale a date is written in, and the
// result is placed in a <bdi> by the caller so an Arabic date inside an English sentence (or the reverse)
// keeps its own direction instead of dragging the words around it.

export function uiLocale(): string {
  if (typeof document !== "undefined") {
    const lang = document.documentElement.lang;
    if (lang) return lang;
  }
  return typeof navigator !== "undefined" && navigator.language ? navigator.language : "en";
}

/** Built formatters, by locale and shape.
 *
 *  `new Intl.DateTimeFormat(...)` is expensive - it resolves locale data on every construction - and a date
 *  is written on every render of the note's own bar, so a keystroke was building a formatter. There are only
 *  a handful of shapes and one locale, so they are built once and kept. */
const formatters = new Map<string, Intl.DateTimeFormat>();
const formatter = (locale: string, key: string, options: Intl.DateTimeFormatOptions) => {
  const id = `${locale}|${key}`;
  let built = formatters.get(id);
  if (!built) {
    built = new Intl.DateTimeFormat(locale, options);
    formatters.set(id, built);
  }
  return built;
};

/** A day, in the page's language. The year appears only when the day is not in the current year. */
export function formatDay(value: number | string | Date, now: Date = new Date()): string {
  const d = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(d.getTime())) return "";
  const sameYear = d.getFullYear() === now.getFullYear();
  return formatter(uiLocale(), sameYear ? "day" : "day-year", {
    day: "numeric",
    month: "short",
    ...(sameYear ? {} : { year: "numeric" }),
  }).format(d);
}

/** A day and a time, for a list where the hour matters. */
export function formatDayTime(value: number | string | Date): string {
  const d = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(d.getTime())) return "";
  return formatter(uiLocale(), "day-time", {
    day: "numeric",
    month: "short",
    hour: "numeric",
    minute: "2-digit",
  }).format(d);
}
