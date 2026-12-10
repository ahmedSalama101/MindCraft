/** Frontmatter: the `---` block at the top of a note, read as properties instead of as body text.
 *
 *  Before this module a `---` / `title: Hi` / `---` block rendered as a horizontal rule followed by a
 *  second-level heading that read "title: Hi", because markdown reads a line of text under a `---` as a
 *  setext heading. The block is not prose, so it is not rendered as prose: it is parsed into key/value
 *  pairs and drawn as the note's properties, and the reader never sees the delimiters.
 *
 *  The block stays in `Note.content`. That is the decision this module is built around (ADR-0026): the
 *  note's text is the source of truth, so a backup, a sync and the editor's own undo already carry the
 *  block, and there is no second copy of it to drift. Nothing here writes to a note.
 *
 *  What is supported is the YAML a person actually writes in a note: top-level `key: value`, a quoted
 *  value, an inline list `[a, b]` and a block list of `- item` lines. A nested map is not modelled; its
 *  lines are kept out of the properties rather than shown as a broken value, and the text itself is
 *  untouched in the note.
 */

export type Property = {
  key: string;
  /** One entry for a scalar, many for a list. */
  values: string[];
};

/** The shape other modules consume. It is deliberately small and stable: `properties` is the parsed key and
 *  value data, `body` is the note with the block removed, and `bodyStart` maps an offset in `body` back to
 *  the note. Nothing else about a note is in here, and nothing here is written back to a note. */
export type Frontmatter = {
  /** The block exactly as written, delimiters and their newlines included. */
  raw: string;
  /** Everything after the closing delimiter. */
  body: string;
  /** Where `body` starts in the note, so a caller can map an offset back. */
  bodyStart: number;
  /** The pairs, in the order they were written. Empty for an empty block. */
  properties: Property[];
};

/** The closing line: `---` or `...`, alone on its line. A `---` with text after it is a horizontal rule. */
const DELIMITER = /^(?:---|\.\.\.)[ \t]*\r?$/;

/** A key is one line, no colon, no leading dash: `title`, `created at`, `aliases`. */
const KEY = /^([A-Za-z0-9_\u0600-\u06FF][\w\u0600-\u06FF .-]{0,79}):[ \t]*(.*)$/;

/** A list item under its key, indented the way YAML requires. */
const LIST_ITEM = /^[ \t]+-[ \t]+(.*)$/;

/** How far into a note the closing delimiter is looked for. A note that opens with `---` and never
 *  closes it is a note with a horizontal rule at the top, and a scan of the whole file would let one
 *  stray `---` a thousand lines down turn the entire note into properties. 200 lines is past any real
 *  header and keeps the scan linear on a huge note. */
export const MAX_FRONTMATTER_LINES = 200;

/** Splits a note into its frontmatter block and its body, or null when the note has none. */
export function parseFrontmatter(content: string): Frontmatter | null {
  // The opening delimiter has to be the first line. A leading blank line means the `---` is a rule in
  // the body, which is how markdown reads it too.
  if (!/^---[ \t]*\r?\n/.test(content)) return null;
  const lines = content.split("\n");
  let close = -1;
  const limit = Math.min(lines.length, MAX_FRONTMATTER_LINES + 1);
  for (let i = 1; i < limit; i++) {
    if (DELIMITER.test(lines[i])) {
      close = i;
      break;
    }
  }
  if (close < 0) return null;
  const raw = lines.slice(0, close + 1).join("\n") + "\n";
  return {
    raw,
    body: content.slice(raw.length),
    bodyStart: raw.length,
    properties: parseProperties(lines.slice(1, close)),
  };
}

/** What the block holds that this panel cannot draw as a row.
 *
 *  Two different things get lost when the block is read as properties, and both used to happen in silence:
 *  a line that is not a property at all (a nested map, a multi-line value, a JSON block) is kept in the note
 *  and dropped from the panel, and a block that opens and never closes is not frontmatter, so the note is
 *  read as text. A person who wrote a property and cannot see it needs to be told which of those it is,
 *  in words, rather than being shown an empty panel.
 */
export type FrontmatterGaps = {
  /** Lines inside the block that are neither a property, nor a list item of one, nor blank, nor a comment. */
  unreadable: number;
  /** The first such line, trimmed and short enough to quote back, so it can be recognised. */
  sample: string;
  /** The note opens with `---` and the block never closes inside the scan. */
  unclosed: boolean;
};

const NO_GAPS: FrontmatterGaps = { unreadable: 0, sample: "", unclosed: false };

export function frontmatterGaps(content: string): FrontmatterGaps {
  if (!/^---[ \t]*\r?\n/.test(content)) return NO_GAPS;
  const lines = content.split("\n");
  let close = -1;
  const limit = Math.min(lines.length, MAX_FRONTMATTER_LINES + 1);
  for (let i = 1; i < limit; i++) {
    if (DELIMITER.test(lines[i])) { close = i; break; }
  }
  if (close < 0) return { unreadable: 0, sample: "", unclosed: true };
  let unreadable = 0;
  let sample = "";
  let open = false;
  for (let i = 1; i < close; i++) {
    const line = lines[i];
    if (!line.trim() || line.trimStart().startsWith("#")) continue;
    if (KEY.test(line)) { open = true; continue; }
    if (open && LIST_ITEM.test(line)) continue;
    unreadable++;
    if (!sample) sample = line.trim().slice(0, 60);
  }
  return { unreadable, sample, unclosed: false };
}

/** The same note with the frontmatter replaced by spaces, one for one, so every offset in the result is
 *  the offset of the same character in the note. That is what lets search index the body while a snippet
 *  still points at the right place. */
export function blankFrontmatter(content: string): string {
  const fm = parseFrontmatter(content);
  if (!fm) return content;
  return fm.raw.replace(/[^\n]/g, " ") + fm.body;
}

/** Unquotes a scalar and drops a YAML comment from its end. */
function scalar(raw: string): string {
  let v = raw.trim();
  // `#` starts a comment only when a space comes before it, so a value that is itself a tag (`#work`)
  // stays a value and `me # not part of it` loses its trailing remark.
  const hash = v.search(/\s#/);
  if (hash >= 0 && !/^["']/.test(v)) v = v.slice(0, hash).trim();
  if (v.length >= 2 && ((v.startsWith('"') && v.endsWith('"')) || (v.startsWith("'") && v.endsWith("'")))) {
    v = v.slice(1, -1);
  }
  return v.trim();
}

/** `[a, b]` to its items. Quotes inside the list are honoured so `["a, b", c]` is two items. */
function inlineList(raw: string): string[] | null {
  const v = raw.trim();
  if (!v.startsWith("[") || !v.endsWith("]")) return null;
  const inner = v.slice(1, -1).trim();
  if (!inner) return [];
  const out: string[] = [];
  let cur = "";
  let quote: string | null = null;
  for (const ch of inner) {
    if (quote) {
      if (ch === quote) quote = null;
      else cur += ch;
      continue;
    }
    if (ch === '"' || ch === "'") { quote = ch; continue; }
    if (ch === ",") { out.push(cur.trim()); cur = ""; continue; }
    cur += ch;
  }
  out.push(cur.trim());
  return out.filter(Boolean);
}

/** The key/value pairs of a frontmatter block. Pure, so a test can pin the grammar without a note. */
export function parseProperties(lines: readonly string[]): Property[] {
  const out: Property[] = [];
  let open: Property | null = null;
  for (const line of lines) {
    if (!line.trim() || line.trimStart().startsWith("#")) continue;
    const item = LIST_ITEM.exec(line);
    if (item && open) {
      const value = scalar(item[1]);
      if (value) open.values.push(value);
      continue;
    }
    const m = KEY.exec(line);
    if (!m) continue; // a nested map or a continuation line: kept in the note, not modelled here
    const key = m[1].trim();
    const raw = m[2];
    const list = inlineList(raw);
    const values = list ?? (scalar(raw) ? [scalar(raw)] : []);
    open = { key, values };
    out.push(open);
  }
  return out;
}

const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&#39;");

/** The properties block drawn at the top of the note. Every value is escaped text: a property is a value
 *  a person typed, never markup, so a key or a value cannot bring an element into the reader. */
export function renderProperties(properties: readonly Property[]): string {
  if (!properties.length) return "";
  const rows = properties
    .map((p) => {
      const value = p.values.length
        ? p.values.map((v) => `<span class="property-item">${esc(v)}</span>`).join("")
        : `<span class="property-item property-empty">empty</span>`;
      return `<div class="property"><span class="property-key">${esc(p.key)}</span><span class="property-value">${value}</span></div>`;
    })
    .join("");
  return `<div class="properties" dir="auto" aria-label="Properties">${rows}</div>`;
}
