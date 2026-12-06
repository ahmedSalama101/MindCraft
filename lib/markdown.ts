import { Marked, type Tokens, type TokenizerAndRendererExtension } from "marked";
import DOMPurify from "dompurify";
import { Note, findByTitle } from "./notes";
import { urlFor } from "./attachments";
import { linkAtStart } from "./links";
import { classLanguage, isHighlightable, TOKEN_CLASSES } from "./highlight";
import { renderMath } from "./math";
import { beginRender, renderEmbed } from "./embed";

const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&#39;");

let ctx: Note[] = [];

/**
 * Raw HTML in markdown is never rendered (it is shown as text), remote images are never rendered
 * (they would let a note or a model answer leak data through image URLs), and wiki links are
 * produced by a tokenizer, not by string substitution. The only image that can render is a file
 * stored on this device, referenced as `attach:<id>`, which becomes a blob: URL we created ourselves.
 */

/** `$…$`, on one line, opening and closing on a non-space, and not followed by a digit: that last rule is
 *  what keeps "costs $5 and $10" as money rather than as a formula. The `$` itself must not be escaped
 *  (marked turns `\$` into text before this is tried) and `$$` is the block form, handled below. */
const INLINE_MATH = /^\$(?![\s$])((?:\\.|[^\\$\n])+?)(?<!\s)\$(?![\d$])/;

/** `$$\n…\n$$`, and the one-line `$$…$$`. The closing fence has to be alone on its line in the multi-line
 *  form, which is what stops a stray `$$` in prose from swallowing the rest of the note. */
const BLOCK_MATH_FENCED = /^\$\$[ \t]*\n([\s\S]+?)\n[ \t]*\$\$[ \t]*(?:\n+|$)/;
const BLOCK_MATH_LINE = /^\$\$([^\n$]+)\$\$[ \t]*(?:\n+|$)/;

/** How far into what is left of the note a display fence is looked for, so that scan stays linear over
 *  the whole note instead of quadratic. */
const START_WINDOW = 4_096;

/** The longest inline formula the tokenizer will look for. It is asked once per inline token, so an
 *  unbounded expression scans the whole remainder at every `$` that cannot close, which is quadratic on a
 *  note full of dollars. The bound keeps that scan linear, and it is set far past any formula a person
 *  writes: a formula longer than 8,192 characters is not a formula, and the note-wide guard below catches
 *  the notes that would otherwise pay for the scan. */
const INLINE_MATH_MAX = 8_192;

/** A note with more `$` than this gets no math at all: every `$` stays text. Counting the dollars once is
 *  linear, and it is what keeps a pathological note from paying for math at every one of them. 20,000 is
 *  far past any note a person writes (a long price list has a few hundred); a note that trips it is a
 *  note full of dollars, where math was never going to parse anyway. */
export const MAX_MATH_CANDIDATES = 20_000;

/** Set by the parse entry points, read synchronously by the tokenizers below. */
let mathOff = false;

function tooManyDollars(src: string): boolean {
  let n = 0;
  let at = src.indexOf("$");
  while (at >= 0) {
    n += 1;
    if (n > MAX_MATH_CANDIDATES) return true;
    at = src.indexOf("$", at + 1);
  }
  return false;
}

const mathInline: TokenizerAndRendererExtension = {
  name: "mathInline",
  level: "inline",
  start(src: string) {
    if (mathOff) return;
    // Only point at a `$` that could actually open a formula. Pointing at every `$` is quadratic on a
    // note full of them: marked asks this once per inline token, and a run of unmatched dollars makes one
    // token per character, so each call would rescan the whole remainder. Skipping the ones that cannot
    // open anything lets a note like "$$$$$$…" come back as one text token instead.
    // The scan is bounded: marked asks this once per inline token, so a run of unmatched dollars turns
    // into one token per character and an unbounded scan here is quadratic (200,000 dollars took the
    // better part of a minute). Past this window the inline lexer simply hands the text on.
    let at = src.indexOf("$");
    while (at >= 0) {
      const next = src[at + 1];
      if (next !== undefined && next !== "$" && !/\s/.test(next)) return at;
      at = src.indexOf("$", at + 1);
    }
    return undefined;
  },
  tokenizer(src: string) {
    if (mathOff) return;
    // Cheap reject first: a `$` that cannot open a formula is settled without touching the expression.
    const next = src[1];
    if (src[0] !== "$" || next === undefined || next === "$" || /\s/.test(next)) return;
    const window = src.length > INLINE_MATH_MAX ? src.slice(0, INLINE_MATH_MAX) : src;
    const m = INLINE_MATH.exec(window);
    if (!m) return;
    return { type: "mathInline", raw: m[0], text: m[1] };
  },
  renderer(t) {
    const tok = t as unknown as { text: string };
    return renderMath(tok.text, false);
  },
};

/** Whether the `$$` at `at` could open a display fence at all. marked takes a block `start` hint as a
 *  place to cut, so pointing at a `$$` that cannot open anything (a third dollar, a fence with nothing on
 *  its line) clips the paragraph into one block per character, and every one of those blocks rescans what
 *  is left of the note. */
function opensFence(src: string, at: number): boolean {
  const after = src[at + 2];
  if (after === undefined || after === "$") return false;
  const lineEnd = src.indexOf("\n", at + 2);
  const tail = src.slice(at + 2, lineEnd < 0 ? Math.min(src.length, at + 66) : lineEnd);
  if (tail.trim() === "") return /^[ \t]*\n/.test(src.slice(at + 2, at + 16));
  return true;
}

/** A display formula is its own top-level block, so it can never merge into the paragraph above or below
 *  it. Inside a fenced code block it is not seen at all: the fence consumes its own content first. */
const mathBlock: TokenizerAndRendererExtension = {
  name: "mathBlock",
  level: "block",
  start(src: string) {
    if (mathOff) return;
    // Only a fence that begins a line can open a display block. Pointing at any `$$` would clip the
    // paragraph around a lone `$$` in prose into two blocks, which is a block boundary moving for no
    // reason.
    //
    // The search is bounded on purpose. marked asks this for every block with everything that is left of
    // the note, so an unbounded scan is quadratic: on a 20,000-paragraph note it cost about three seconds.
    // A fence further than START_WINDOW into a paragraph stays text, which is what a lone `$$` in prose
    // does anyway.
    let at = src.startsWith("$$") ? 0 : src.indexOf("$$");
    while (at >= 0 && at <= START_WINDOW) {
      let i = at;
      let spaces = 0;
      while (i > 0 && (src[i - 1] === " " || src[i - 1] === "\t") && spaces <= 3) {
        i -= 1;
        spaces += 1;
      }
      if (spaces <= 3 && (i === 0 || src[i - 1] === "\n") && opensFence(src, at)) return at;
      at = src.indexOf("$$", at + 2);
    }
    return undefined;
  },
  tokenizer(src: string) {
    if (mathOff) return;
    const m = BLOCK_MATH_FENCED.exec(src) ?? BLOCK_MATH_LINE.exec(src);
    if (!m) return;
    return { type: "mathBlock", raw: m[0], text: m[1] };
  },
  renderer(t) {
    const tok = t as unknown as { text: string };
    return `${renderMath(tok.text, true)}\n`;
  },
};

const md = new Marked({ gfm: true, breaks: true, async: false });
md.use({
  extensions: [mathBlock, mathInline, {
    name: "wikilink", level: "inline",
    // start() is a hint, not the reader: the anchored linkAtStart match decides where a link begins, and
    // marked tries an inline extension at every position before its own escape rule. ADR-0022 Amendment 1
    // measured this; a second reader here disagreed with the scan and bought nothing.
    start(src: string) { return src.indexOf("[["); },
    tokenizer(src: string) {
      // the grammar is lib/links.ts and only lib/links.ts; a second expression here is how the reader
      // and the backlinks drifted apart before
      const l = linkAtStart(src);
      if (l) return { type: "wikilink", raw: l.raw, target: l.target, label: l.label, heading: l.heading, embed: l.embed };
    },
    renderer(t) {
      const tok = t as unknown as { target: string; label: string; heading?: string; embed?: boolean };
      // The one branch point transclusion adds to this file: an embed is drawn by lib/embed.ts, which owns
      // the cycle stack, the depth cap and the character budget.
      if (tok.embed) return renderEmbed(tok, ctx, renderMarkdown);
      const ok = !!findByTitle(ctx, tok.target);
      return `<span class="wikilink${ok ? "" : " missing"}" role="link" tabindex="0" data-wiki="${esc(tok.target)}">${esc(tok.label)}</span>`;
    },
  }],
  renderer: {
    html(t: Tokens.HTML | Tokens.Tag) { return esc(t.text); },
    code(t: Tokens.Code) {
      // The block leaves here as escaped text with the language it asked for. Colouring happens after the
      // note has painted (lib/highlight-hydrate.ts), so opening a code-heavy note never waits for a
      // grammar; the editor's textarea is never involved either way.
      const lang = classLanguage(t.lang || "");
      const state = isHighlightable(lang) ? "pending" : "settled";
      return `<pre data-hl="${state}"><code${lang ? ` class="language-${lang}"` : ""}>${esc(t.text.replace(/\n$/, ""))}</code></pre>\n`;
    },
    image(t: Tokens.Image) {
      const src = t.href || "";
      const alt = esc(t.text || "");
      if (src.startsWith("attach:")) {
        const url = urlFor(src.slice(7));
        if (url) return `<img src="${esc(url)}" alt="${alt}" class="attach-img">`;
        return `<span class="attach-missing">[missing file: ${alt || "attachment"}]</span>`;
      }
      return alt;
    },
    link(t: Tokens.Link) {
      const href = t.href || "";
      if (href.startsWith("attach:")) {
        const url = urlFor(href.slice(7));
        if (!url) return `<span class="attach-missing">[missing file: ${esc(t.text || "attachment")}]</span>`;
        return `<a href="${esc(url)}" download="${esc(t.text || "file")}">${this.parser.parseInline(t.tokens)}</a>`;
      }
      return `<a href="${esc(href)}">${this.parser.parseInline(t.tokens)}</a>`;
    },
  },
});

/** Every class the reader may carry outside a formula. Reviewed on purpose: a class arriving from a
 *  library is a class this list does not have, and the sanitiser drops it instead of styling the note
 *  with something nobody looked at. */
export const ALLOWED_CLASSES = [
  "wikilink", "missing", "attach-img", "attach-missing",
  "math", "math-block", "math-error", "math-pending",
  // An embed's own elements (ADR-0022): the box, its caption, its body, and the line that says why an
  // embed was refused or not written.
  "embed", "embed-caption", "embed-body", "embed-note",
  "embed-missing", "embed-circular", "embed-refused",
  ...TOKEN_CLASSES,
];

/** KaTeX names its own internals (`mfrac`, `vlist-t2`, `reset-size6`, …). Inside a formula those are the
 *  library's vocabulary and there are far too many to list, so they are allowed by shape, and only inside
 *  the `.math` wrapper this renderer produced. */
export const MATH_CLASS = /^[a-z][a-z0-9-]{0,24}$/;

/** The CSS properties KaTeX sets inline to lay a formula out. Anything else is dropped. */
export const MATH_STYLE_PROPS = new Set([
  "height", "min-height", "width", "min-width", "max-width", "vertical-align",
  "top", "left", "right", "bottom",
  "margin", "margin-top", "margin-right", "margin-bottom", "margin-left",
  "padding", "padding-top", "padding-right", "padding-bottom", "padding-left",
  "border-bottom-width", "border-top-width", "border-left-width", "border-right-width",
  "font-size", "line-height", "letter-spacing", "color", "background-color", "white-space", "text-align",
]);

const STYLE_VALUE = /^[#%.,+\-\w\s()]+$/;

/** A KaTeX style value, or null. A single declaration that is not on the list drops the whole attribute,
 *  which is the safe direction: a formula loses some spacing, never a property nobody reviewed. */
export function safeMathStyle(value: string): string | null {
  const kept: string[] = [];
  for (const declaration of value.split(";")) {
    const text = declaration.trim();
    if (!text) continue;
    const colon = text.indexOf(":");
    if (colon < 0) return null;
    const prop = text.slice(0, colon).trim().toLowerCase();
    const val = text.slice(colon + 1).trim();
    if (!MATH_STYLE_PROPS.has(prop)) return null;
    if (!STYLE_VALUE.test(val)) return null;
    if (/url|expression|javascript|import|var\(|attr\(|\\/i.test(val)) return null;
    kept.push(`${prop}:${val}`);
  }
  return kept.length ? kept.join(";") : null;
}

const LANGUAGE_CLASS = /^language-[\w-]{1,30}$/;

const TAGS = ["div", "p", "br", "hr", "h1", "h2", "h3", "h4", "h5", "h6", "ul", "ol", "li", "blockquote", "pre", "code", "em", "strong", "del", "a", "span", "table", "thead", "tbody", "tr", "th", "td", "input", "img"];
// `style` and the two aria attributes are here for one element only, the formula wrapper and KaTeX's own
// spans inside it; the hook below removes them everywhere else. `dir` is here for the embed elements, and
// the hook is what keeps it there.
const ATTRS = ["href", "title", "class", "data-wiki", "type", "checked", "disabled", "align", "start", "role", "tabindex", "src", "alt", "download", "style", "aria-label", "aria-hidden", "dir"];

/** The only elements that may carry `dir`: the embed box, its caption, its body and the line the app writes
 *  itself (a refusal, or "not written yet"). `dir` is what lets an Arabic note embedded in an English one
 *  read in its own direction, and nothing else in a rendered note has a reason to set one. */
const DIR_OK = /^(embed|embed-caption|embed-body|embed-note)$/;

let hooked = false;
function hook() {
  if (hooked || typeof window === "undefined") return;
  hooked = true;
  DOMPurify.addHook("afterSanitizeAttributes", (node) => {
    const el = node as Element;
    const tag = el.tagName;
    // Resolved only when something needs it: most elements carry neither a class nor a style, and
    // walking up the tree for every one of them is what a 760,000-character note pays for.
    let inMathCache: boolean | null = null;
    const inMath = () => (inMathCache ??= el.closest(".math") !== null);
    if (el.hasAttribute("class")) {
      const keep = (el.getAttribute("class") || "").split(/\s+/).filter((c) => ALLOWED_CLASSES.includes(c) || LANGUAGE_CLASS.test(c) || (inMath() && MATH_CLASS.test(c)));
      keep.length ? el.setAttribute("class", keep.join(" ")) : el.removeAttribute("class");
    }
    if (el.hasAttribute("style")) {
      const safe = inMath() ? safeMathStyle(el.getAttribute("style") || "") : null;
      if (safe) el.setAttribute("style", safe); else el.removeAttribute("style");
    }
    if (tag === "IMG") {
      // Only blob: URLs that this app created for a file stored on this device.
      const src = el.getAttribute("src") || "";
      if (!/^blob:/i.test(src)) { el.remove(); return; }
      el.setAttribute("loading", "lazy");
    }
    if (tag === "A") {
      const href = el.getAttribute("href") || "";
      if (!href) { el.replaceWith(...Array.from(el.childNodes)); return; }
      if (/^blob:/i.test(href)) {
        if (!el.hasAttribute("download")) el.setAttribute("download", "");
        return;
      }
      el.setAttribute("target", "_blank");
      el.setAttribute("rel", "noopener noreferrer nofollow");
    }
    if (tag === "INPUT") {
      // DOMPurify drops `type` before this hook runs, so decide by where an input can come from: raw
      // HTML in a note is escaped as text by the renderer, so the only input left is a task checkbox.
      el.setAttribute("type", "checkbox");
      el.setAttribute("disabled", "");
    }
    // `dir` is allowed through only for the embed elements that need it (see DIR_OK), so a direction
    // cannot be set on anything else in a note.
    if (el.hasAttribute("dir") && !Array.from(el.classList).some((c) => DIR_OK.test(c))) el.removeAttribute("dir");
    // data-* attributes are allowed through DOMPurify only so that the wiki link target and a formula's
    // pending LaTeX survive; every other one is removed.
    const isMathSpan = tag === "SPAN" && el.classList.contains("math");
    const keepData = (name: string) =>
      (tag === "SPAN" && name === "data-wiki" && el.classList.contains("wikilink")) ||
      (isMathSpan && (name === "data-tex" || name === "data-display")) ||
      (tag === "PRE" && name === "data-hl");
    for (const name of el.getAttributeNames()) {
      if (name.startsWith("data-") && !keepData(name)) {
        el.removeAttribute(name);
      }
    }
    const isWiki = tag === "SPAN" && el.hasAttribute("data-wiki") && el.classList.contains("wikilink");
    const isMath = tag === "SPAN" && el.classList.contains("math");
    if (!isWiki && !isMath) {
      el.removeAttribute("data-wiki");
      el.removeAttribute("role");
      el.removeAttribute("tabindex");
    }
    // The formula's own label is what a screen reader reads; the glyphs KaTeX draws beside it are hidden
    // from it. Both attributes only survive inside the wrapper this renderer produced.
    for (const name of el.getAttributeNames()) {
      if (!name.toLowerCase().startsWith("aria-")) continue;
      const keepLabel = name === "aria-label" && isMath;
      const keepHidden = name === "aria-hidden" && inMath();
      if (!keepLabel && !keepHidden) el.removeAttribute(name);
    }
  });
}

/** Renders everything it is given. There is no silent cut: a note used to be sliced to 500,000 characters
 *  here while the store held two million, so the last part of a long note was stored, searchable and
 *  invisible. A very large note is split by the caller (see splitForRender) and the reader is told. */
/** The markdown parse gets sharply more expensive as "[" characters pile up: about 0.5 s at 25k, 1.9 s
 *  at 50k, 7.4 s at 100k. A hostile backup can contain such a note, so the renderer never hands one parse
 *  more than this many brackets. Measured on this renderer, 5k stays well inside a frame budget. */
export const MAX_BRACKETS_PER_PARSE = 5_000;

/** The largest chunk handed to one parse when brackets are sparse. */
const CHUNK_CHARS = 200_000;

/** Where a chunk must not end: inside a fenced code block or a display formula. Splitting one of those
 *  would render two broken halves (a fence that never closes, a `$$` with no partner), which is exactly
 *  the kind of quiet corruption this renderer is supposed to refuse. Returns the start of the block that
 *  is still open at `end`, or `end` when nothing is. */
function unclosedBlockStart(content: string, at: number, end: number): number {
  const slice = content.slice(at, end);
  let open = -1;
  let fence: string | null = null;
  let math = false;
  const lineStarts: number[] = [0];
  for (let i = 0; i < slice.length; i++) if (slice[i] === "\n") lineStarts.push(i + 1);
  for (const start of lineStarts) {
    const line = slice.slice(start, slice.indexOf("\n", start) < 0 ? slice.length : slice.indexOf("\n", start));
    const fenceMatch = /^ {0,3}(`{3,}|~{3,})/.exec(line);
    if (fence) {
      if (fenceMatch && fenceMatch[1][0] === fence[0] && fenceMatch[1].length >= fence.length) {
        fence = null;
        open = -1;
      }
      continue;
    }
    if (fenceMatch) { fence = fenceMatch[1]; open = at + start; continue; }
    if (/^ {0,3}\$\$[ \t]*$/.test(line)) {
      math = !math;
      open = math ? at + start : -1;
    }
  }
  return open > at ? open : end;
}

/** Splits a note into render chunks, in order, with every character in exactly one chunk. A chunk ends at
 *  a block boundary where one is close, and is pulled back until it holds at most `maxBrackets` "["s, so
 *  no single parse can freeze the tab. A fenced code block or a display formula is never split across
 *  two chunks. Nothing is dropped: the reader renders the chunks one after another and a long note says
 *  so. */
export function renderChunks(content: string, maxBrackets = MAX_BRACKETS_PER_PARSE): string[] {
  if (!content) return [""];
  const out: string[] = [];
  let at = 0;
  const countBrackets = (from: number, to: number) => {
    let n = 0;
    for (let i = from; i < to; i++) if (content[i] === "[") n++;
    return n;
  };
  while (at < content.length) {
    let end = Math.min(content.length, at + CHUNK_CHARS);
    const nextBreak = content.indexOf("\n\n", end);
    if (nextBreak !== -1 && nextBreak + 2 - end < 20_000) end = Math.min(content.length, nextBreak + 2);
    end = unclosedBlockStart(content, at, end);
    let brackets = countBrackets(at, end);
    while (brackets > maxBrackets && end - at > 1) {
      end = at + Math.max(1, Math.floor((end - at) / 2));
      brackets = countBrackets(at, end);
    }
    out.push(content.slice(at, end));
    at = end;
  }
  return out;
}

/** The top-level blocks of a note, as marked reads them, without rendering anything. This is the list a
 *  live preview needs: it is the same lexer the reader uses, so a block cannot mean one thing in the
 *  preview and another in the reader.
 *
 *  marked parses inline tokens onto every block token, which is not what a live preview keys on, so they
 *  are stripped here: the result is blocks only, all the way down. Block structure (`items`, `header`,
 *  `rows`) is kept. */
const stripCell = (cell: Tokens.TableCell): Tokens.TableCell => {
  const rest = { ...cell } as unknown as Tokens.Generic;
  delete rest.tokens;
  return rest as unknown as Tokens.TableCell;
};

const stripInline = (token: Tokens.Generic): Tokens.Generic => {
  const rest: Tokens.Generic = { ...token };
  delete rest.tokens;
  if (Array.isArray(rest.items)) rest.items = (rest.items as Tokens.Generic[]).map(stripInline);
  if (Array.isArray(rest.header)) rest.header = (rest.header as Tokens.TableCell[]).map(stripCell);
  if (Array.isArray(rest.rows)) rest.rows = (rest.rows as Tokens.TableCell[][]).map((row) => row.map(stripCell));
  return rest;
};

export const lexBlocks = (src: string) => {
  mathOff = tooManyDollars(src);
  return (md.lexer(src) as Tokens.Generic[]).map(stripInline);
};

export function renderMarkdown(content: string, notes: Note[]): string {
  hook();
  ctx = notes;
  // An embed renders its target through this same function, so the outermost call is where a render pass
  // begins: the cycle stack and the character budget in lib/embed.ts belong to it, and the nested calls
  // share them. The output is still a pure function of (text, notes) - the pass is reset on every call.
  const end = beginRender(content);
  // `mathOff` is module state the tokenizers read while parsing, and a nested render happens in the middle
  // of the parent's parse: without this, an embed of a dollar-heavy note would switch math off for the rest
  // of the note around it.
  const outerMathOff = mathOff;
  try {
    mathOff = tooManyDollars(content);
    const html = md.parse(content) as string;
    return DOMPurify.sanitize(html, {
      ALLOWED_TAGS: TAGS, ALLOWED_ATTR: ATTRS, ALLOW_DATA_ATTR: true, ALLOW_ARIA_ATTR: true,
      // `dir` is a value attribute, not a URL, but DOMPurify checks every allowed attribute's value against
      // ALLOWED_URI_REGEXP and would drop "auto". Naming it here is what lets it through; the hook below is
      // what keeps it on the three embed elements and nowhere else.
      ADD_URI_SAFE_ATTR: ["dir"],
      ALLOWED_URI_REGEXP: /^(?:https?:|mailto:|blob:)/i, FORBID_ATTR: ["id", "name"], FORBID_TAGS: ["style", "script", "form", "iframe", "svg", "math"],
    });
  } finally {
    mathOff = outerMathOff;
    end();
  }
}
