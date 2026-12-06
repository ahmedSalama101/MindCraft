/** The one place that decides what a wiki link is.
 *
 *  A note's text is markdown, and `[[x]]` inside a code span, a fenced or indented code block, an
 *  escaped bracket pair or an HTML comment is not a link: the renderer shows it as plain text. Before
 *  this module existed the app had a second, simpler parser (LINK_RE) that searched the raw string, so
 *  backlinks, the graph, related notes, the orphan filter and the rename rewrite all counted links the
 *  reader never sees, and a rename rewrote literal text inside code blocks.
 *
 *  The scan blanks those regions first, with spaces of the same length, so a match's offsets are its
 *  offsets in the real text. That is what lets one pass both answer "what are the links" and rewrite
 *  one of them, instead of a second pass that could disagree.
 */

export type WikiLink = {
  /** The note this link points at, trimmed, without heading or alias. */
  target: string;
  /** The `#section` after the target, when the link has one. */
  heading?: string;
  /** The alias exactly as written, when the link has one. */
  alias?: string;
  /** What the reader sees: the alias when there is one, otherwise the target. */
  label: string;
  /** How the alias was written. In a table cell the pipe must be escaped, and a rewrite has to keep it
   *  that way or the cell splits. */
  separator: "|" | "\\|";
  /** Offsets of the whole `[[...]]` in the source, so a rewrite splices instead of searching again. */
  start: number;
  end: number;
  /** The exact text of the link as written. */
  raw: string;
  /** True for `![[Target]]`: the same link, drawn as the target's body instead of its name. */
  embed: boolean;
};

export const norm = (s: string) => s.trim().toLowerCase();

/** `target`, optional `#heading`, optional `|alias`. An escaped pipe counts as the alias separator,
 *  because that is how a link inside a table cell has to be written, and the renderer reads it that way.
 *  A backslash is not allowed inside the target, so `[[a\|b]]` cannot be mistaken for a target ending in
 *  a backslash. */
const LINK = /!?\[\[([^\]|#\n\\]+?)(?:#([^\]|\n]*?))?(?:(\\?)\|([^\]\n]+?))?\]\]/g;

/** The same expression anchored at the start, for a renderer that is handed the rest of the text and has
 *  to decide whether a link begins here. It is the same grammar as the scan, so the two cannot drift. */
const LINK_AT = new RegExp(`^${LINK.source}`);

export type LinkParts = {
  /** The whole `[[...]]` as written. */
  raw: string;
  /** The note the link points at, trimmed, without heading or alias. */
  target: string;
  heading?: string;
  alias?: string;
  /** What the reader sees. */
  label: string;
  separator: "|" | "\\|";
  /** True when the link was written with the `!` that asks the renderer to draw its target. */
  embed: boolean;
};

/** Reads a link that begins exactly at the start of `src`, or null. This is the one place the grammar is
 *  read, so the renderer and the link set cannot disagree about what a link is. */
export function linkAtStart(src: string): LinkParts | null {
  const m = LINK_AT.exec(src);
  if (!m) return null;
  const heading = m[2];
  const alias = m[4];
  return {
    raw: m[0],
    embed: m[0].startsWith("!"),
    target: (m[1] ?? "").trim(),
    ...(heading && heading.trim() ? { heading: heading.trim() } : {}),
    ...(alias !== undefined ? { alias: alias.trim() } : {}),
    label: (alias ?? m[1] ?? "").trim(),
    separator: m[3] ? "\\|" : "|",
  };
}

const FENCE_OPEN = /^ {0,3}(`{3,}|~{3,})[^\n]*$/gm;

function blank(chars: string[], from: number, to: number) {
  for (let i = Math.max(0, from); i < to && i < chars.length; i++) if (chars[i] !== "\n") chars[i] = " ";
}

/** A copy of the text the same length as the original, with the block-level regions that are not prose
 *  replaced by spaces. Newlines survive so line-based rules still work. Code spans are returned as
 *  regions instead of being blanked, because a link's own target may contain one, and blanking it would
 *  damage a link the renderer shows. */
export function maskNonProse(src: string, opts: { blankCodeSpans?: boolean } = {}) {
  const chars = src.split("");
  const lineStarts = [0];
  for (let i = 0; i < src.length; i++) if (src[i] === "\n") lineStarts.push(i + 1);

  // fenced code blocks, including the fence lines themselves
  FENCE_OPEN.lastIndex = 0;
  let open: RegExpExecArray | null;
  while ((open = FENCE_OPEN.exec(src))) {
    const fence = open[1];
    const marker = fence[0];
    const from = open.index;
    const afterOpen = open.index + open[0].length;
    const close = new RegExp(`^ {0,3}\\${marker}{${fence.length},}[ \\t]*$`, "gm");
    close.lastIndex = afterOpen;
    const found = close.exec(src);
    const to = found ? found.index + found[0].length : src.length;
    blank(chars, from, to);
    FENCE_OPEN.lastIndex = to;
  }

  // HTML comments
  for (const m of src.matchAll(/<!--[\s\S]*?-->/g)) blank(chars, m.index!, m.index! + m[0].length);

  // code spans: a run of backticks closed by a run of the same length. Reported, not blanked.
  const codeSpans: [number, number][] = [];
  for (const m of src.matchAll(/(`+)([\s\S]*?)\1/g)) {
    if (chars[m.index!] === " ") continue;
    codeSpans.push([m.index!, m.index! + m[0].length]);
  }

  const lineAt = (k: number) => src.slice(lineStarts[k], k + 1 < lineStarts.length ? lineStarts[k + 1] : src.length);
  const indentOf = (line: string) => (/^[ \t]*/.exec(line) ?? [""])[0].length;

  /** The column where the text of the nearest enclosing list item begins, or 0 outside a list. A code
   *  block inside a list item is indented to that column plus four, which is why "1.  step one" followed
   *  by eight spaces is code while the same text followed by six is prose. */
  const listColumn = (k: number) => {
    for (let j = k - 1; j >= 0; j--) {
      const prev = lineAt(j);
      if (prev.trim() === "") continue;
      const item = /^([ \t]*)([-*+]|\d+[.)])([ \t]+)/.exec(prev);
      if (!item) return 0;
      return item[1].length + item[2].length + item[3].length;
    }
    return 0;
  };

  // indented code blocks: the indent has to reach the enclosing list item's column plus four, and the
  // block has to start after a blank line. Where a line is still arguable, it is read as code: a link the
  // scan misses costs a backlink, and a link it invents gets rewritten inside code by a rename.
  let i = 0;
  while (i < lineStarts.length) {
    const start = lineStarts[i];
    const line = lineAt(i);
    const prevBlank = i === 0 || lineAt(i - 1).trim() === "";
    const threshold = listColumn(i) + 4;
    if (prevBlank && indentOf(line) >= threshold) {
      let to = lineStarts[i + 1] ?? src.length;
      let j = i + 1;
      while (j < lineStarts.length) {
        const next = lineAt(j);
        const end = lineStarts[j + 1] ?? src.length;
        if (next.trim() === "" || indentOf(next) >= threshold) { to = end; j++; continue; }
        break;
      }
      blank(chars, start, to);
      i = j;
      continue;
    }
    i++;
  }

  // backslash escapes: the escaped character can no longer start or end a link. An escaped pipe is left
  // alone on purpose: inside a table cell `\|` is how the alias separator is written. `!` is here because
  // `\![[x]]` is a literal exclamation mark followed by an ordinary link, which is what the renderer draws
  // for it; without this the scan would call it an embed and the two would disagree.
  for (const m of src.matchAll(/\\([\\[\]`*_#~!])/g)) blank(chars, m.index!, m.index! + m[0].length);

  // A caller that has no use for the text inside a code span (the tag scan) gets it blanked too, so
  // there is still exactly one definition of what is not prose.
  if (opts.blankCodeSpans) for (const [from, to] of codeSpans) blank(chars, from, to);

  return { masked: chars.join(""), codeSpans };
}

/** Every link the reader can actually see, in the order they appear, with their offsets. */
export function scanLinks(content: string): WikiLink[] {
  const { masked, codeSpans } = maskNonProse(content);
  const out: WikiLink[] = [];
  for (const m of masked.matchAll(LINK)) {
    const start = m.index!;
    const end = start + m[0].length;
    // a candidate that begins inside a code span is not a link: the reader sees backticks there
    if (codeSpans.some(([s, e]) => start >= s && start < e)) continue;
    // read the pieces from the original text, not the masked copy, so a target containing a code span
    // keeps it instead of coming back full of spaces
    const raw = content.slice(start, end);
    const parts = linkAtStart(raw);
    if (!parts) continue;
    out.push({ ...parts, start, end });
  }
  return out;
}

/** The targets only, which is what backlinks, the graph and the related list need. */
export function linkTargets(content: string): string[] {
  return scanLinks(content).map((l) => l.target);
}

/** Renames every visible link to `from`, splicing at the offsets the scan reported rather than
 *  searching the text a second time. Everything else in the note is untouched, including the same
 *  characters inside code, comments and escapes. */
export function renameLinks(content: string, from: string, to: string): string {
  const want = norm(from);
  let out = "";
  let at = 0;
  for (const l of scanLinks(content)) {
    if (norm(l.target) !== want) continue;
    out += content.slice(at, l.start);
    const heading = l.heading ? `#${l.heading}` : "";
    const alias = l.alias === undefined ? "" : `${l.separator}${l.alias}`;
    // the `!` is part of the link, so a rename has to write it back: without this every embed of the
    // renamed note would silently become a plain link, and nothing in the app would report it
    out += `${l.embed ? "!" : ""}[[${to}${heading}${alias}]]`;
    at = l.end;
  }
  return at === 0 ? content : out + content.slice(at);
}
