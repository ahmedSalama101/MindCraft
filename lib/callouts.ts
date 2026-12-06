/** Callouts: `> [!note] Title` and the family Obsidian ships.
 *
 *  A callout is a blockquote whose first line names a type, so it has to be read before markdown reads
 *  the blockquote: the tokenizer in lib/markdown.ts asks this module whether a `>` line opens one, and
 *  the block's body is parsed as ordinary markdown again, which is why a callout can hold a list, a
 *  fence or another callout.
 *
 *  The type set is Obsidian's, with Obsidian's aliases resolved onto it, so a note written in Obsidian
 *  keeps its meaning here: `hint` is a `tip`, `caution` is a `warning`, `error` is a `danger`, `check` is
 *  a `success`, `help` is a `question`, `cite` is a `quote`, `attention` is a `warning`. A type this app
 *  has never heard of is still drawn as a callout with its own name as the title, which is what Obsidian
 *  does and what keeps a new type from a future version readable.
 */

/** The types with a style of their own, in the order the picker offers them. */
export const CALLOUT_TYPES = [
  "note", "tip", "info", "warning", "danger", "success", "question",
  "quote", "example", "bug", "abstract", "todo", "failure",
] as const;

export type CalloutType = (typeof CALLOUT_TYPES)[number];

/** The title a callout shows when the person wrote none. */
export const CALLOUT_TITLES: Record<CalloutType, string> = {
  note: "Note", tip: "Tip", info: "Info", warning: "Warning", danger: "Danger",
  success: "Success", question: "Question", quote: "Quote", example: "Example",
  bug: "Bug", abstract: "Abstract", todo: "Todo", failure: "Failure",
};

/** Obsidian's aliases, resolved onto the type above. */
const ALIASES: Record<string, CalloutType> = {
  hint: "tip", important: "tip",
  caution: "warning", attention: "warning",
  error: "danger",
  check: "success", done: "success",
  help: "question", faq: "question",
  cite: "quote",
  fail: "failure", missing: "failure",
};

const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&#39;");

/** The class a type gets: a known type is itself, anything else is slugged so a note cannot put arbitrary
 *  characters into a class name. */
export function calloutKind(raw: string): string {
  const name = raw.trim().toLowerCase();
  const known = ALIASES[name] ?? name;
  if ((CALLOUT_TYPES as readonly string[]).includes(known)) return known;
  return name.replace(/[^a-z0-9-]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 24) || "note";
}

/** Whether this is a type with its own colours, or a name this build has not seen. */
export const isKnownCallout = (raw: string): boolean =>
  (CALLOUT_TYPES as readonly string[]).includes(ALIASES[raw.trim().toLowerCase()] ?? raw.trim().toLowerCase());

export type CalloutHeader = { type: string; kind: string; fold: "+" | "-" | null; title: string };

/** Reads the `[!type]± Title` part of a callout's first line, or null when the line is not one. */
export function parseCalloutHeader(line: string): CalloutHeader | null {
  const m = /^\[!([A-Za-z][\w-]{0,23})\]([+-])?[ \t]*(.*)$/.exec(line.trim());
  if (!m) return null;
  const kind = calloutKind(m[1]);
  const written = m[3].trim();
  const fallback = isKnownCallout(m[1]) ? CALLOUT_TITLES[kind as CalloutType] ?? m[1] : m[1];
  return { type: m[1].toLowerCase(), kind, fold: (m[2] as "+" | "-" | undefined) ?? null, title: written || fallback };
}

/** The HTML for one callout.
 *
 *  A foldable callout is a `<details>` element rather than a div with a click handler: the browser
 *  already has one, it works before any script loads, and a screen reader already knows what it is. `-`
 *  starts closed and `+` starts open, which is the marker's whole meaning.
 */
export function renderCallout(header: CalloutHeader, body: string): string {
  const title = esc(header.title);
  const kind = `callout-${header.kind}`;
  if (header.fold) {
    return `<details class="callout ${kind}" data-callout="${header.kind}"${header.fold === "+" ? " open" : ""}><summary class="callout-title">${title}</summary><div class="callout-body">${body}</div></details>`;
  }
  return `<div class="callout ${kind}" data-callout="${header.kind}"><div class="callout-title">${title}</div><div class="callout-body">${body}</div></div>`;
}
