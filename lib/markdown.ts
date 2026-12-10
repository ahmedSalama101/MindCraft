import { Marked, Renderer, type Tokens, type TokenizerAndRendererExtension } from "marked";
import DOMPurify from "dompurify";
import { Note, findByTitle } from "./notes";
import { urlFor } from "./attachments";
import { linkAtStart } from "./links";
import { classLanguage, isHighlightable, TOKEN_CLASSES } from "./highlight";
import { renderMath } from "./math";
import { beginRender, renderEmbed } from "./embed";
import { parseFrontmatter, renderProperties } from "./frontmatter";
import { isColourKey } from "./note-colour";
import { basicProperties, type Basics } from "./property-basics";
import { maskComments } from "./comments";
import { parseCalloutHeader, renderCallout, type CalloutHeader } from "./callouts";
import { createFootnoteState, footnoteEntry, renderFootnoteList, renderFootnoteRef, type FootnoteState } from "./footnotes";
import { ANCHOR_ID, BLOCK_NAME, blockId, headingIdFactory } from "./anchors";
import { taskLabel } from "./tasks";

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

/** One render's own state: the footnotes it collected and the heading ids it has handed out. It is
 *  replaced at the start of every `renderMarkdown` call and put back afterwards, because an embed renders
 *  its target through this same module and must not number its footnotes in the host's list. */
type RenderState = { footnotes: FootnoteState; headingId: (text: string) => string };
let state: RenderState | null = null;
const renderState = (): RenderState =>
  (state ??= { footnotes: createFootnoteState(), headingId: headingIdFactory() });

/** The `data-task` offsets this render is handing out, in the order the checkboxes will be drawn, and
 *  whether a box may be ticked at all. Both belong to one `renderMarkdown` call and are put back
 *  afterwards for the same reason `state` is: an embed renders its target through this module. */
let taskQueue: number[] | null = null;
let tasksLive = false;

/** The offset of every task item's `[`, in the note it is being rendered from.
 *
 *  A ticked box has to write back to the three characters it came from, and marked gives no positions, so
 *  they are recovered here: a token's `raw` is a contiguous slice of its parent's `raw`, in order, which
 *  places every list item exactly. Only the containers that can hold a list item are walked, so a long note
 *  pays for its lists rather than for every inline token it has. */
const TASK_CONTAINERS = new Set(["list", "list_item", "blockquote"]);

function taskOffsets(tokens: Tokens.Generic[], text: string, base: number): number[] {
  const found: number[] = [];
  const walk = (list: Tokens.Generic[], parentRaw: string, parentStart: number) => {
    let cursor = 0;
    for (const t of list) {
      const raw = typeof t.raw === "string" ? t.raw : "";
      const hit = raw ? parentRaw.indexOf(raw, cursor) : -1;
      const at = hit < 0 ? cursor : hit;
      cursor = at + raw.length;
      const start = parentStart + at;
      if (t.type === "list_item" && t.task) {
        // The first `[` in a task item is its checkbox: the marker comes before any content.
        const bracket = raw.indexOf("[");
        if (bracket >= 0) found.push(base + start + bracket);
      }
      const kids = (t.items ?? t.tokens) as Tokens.Generic[] | undefined;
      if (Array.isArray(kids) && TASK_CONTAINERS.has(t.type)) walk(kids, raw, start);
    }
  };
  walk(tokens, text, 0);
  return found;
}

/** `> [!type] Title` and its body.
 *
 *  Read before markdown reads the blockquote, because the first line decides whether this is a callout at
 *  all. The body is lexed again as markdown, so a list, a fence or a callout inside a callout works, and
 *  the callout ends where the run of `>` lines ends, which is where the blockquote would have ended. */
const callout: TokenizerAndRendererExtension = {
  name: "callout",
  level: "block",
  tokenizer(src) {
    // Read line by line rather than splitting `src`: this tokenizer is asked at every block start with
    // everything that is left of the note, and splitting 760,000 characters there once per block is the
    // quadratic cost the renderer's other scanners were already written to avoid.
    const firstEnd = src.indexOf("\n");
    const first = /^[ \t]{0,3}>[ \t]?(.*)$/.exec(src.slice(0, firstEnd < 0 ? src.length : firstEnd));
    if (!first) return;
    const header = parseCalloutHeader(first[1]);
    if (!header) return;
    const body: string[] = [];
    let at = firstEnd < 0 ? src.length : firstEnd + 1;
    while (at < src.length) {
      const nl = src.indexOf("\n", at);
      const quoted = /^[ \t]{0,3}>[ \t]?(.*)$/.exec(src.slice(at, nl < 0 ? src.length : nl));
      if (!quoted) break;
      body.push(quoted[1]);
      at = nl < 0 ? src.length : nl + 1;
    }
    return { type: "callout", raw: src.slice(0, at), header, tokens: this.lexer.blockTokens(body.join("\n")) };
  },
  renderer(t) {
    const tok = t as unknown as { header: CalloutHeader; tokens: Tokens.Generic[] };
    return renderCallout(tok.header, this.parser.parse(tok.tokens)) + "\n";
  },
};

/** `[^label]: the note` — the definition half of a footnote. It draws nothing where it is written: the
 *  text belongs in the list at the end of the note, and leaving it in place is what made it render as its
 *  own paragraph. */
const footnoteDef: TokenizerAndRendererExtension = {
  name: "footnoteDef",
  level: "block",
  tokenizer(src) {
    const m = /^\[\^([^\]\n]{1,64})\]:[ \t]*([^\n]*)(?:\n|$)/.exec(src);
    if (!m) return;
    let at = m[0].length;
    let text = m[2];
    // A definition continues on the lines indented under it, which is how a long footnote is written.
    while (at < src.length) {
      const nl = src.indexOf("\n", at);
      const line = src.slice(at, nl < 0 ? src.length : nl);
      if (!/^[ \t]{2,}\S/.test(line)) break;
      // Joined with a space: a wrapped footnote is one sentence, and `breaks: true` would turn the join
      // into a <br> in the middle of it.
      text += " " + line.trim();
      at = nl < 0 ? src.length : nl + 1;
    }
    return { type: "footnoteDef", raw: src.slice(0, at), label: m[1].trim(), tokens: this.lexer.inlineTokens(text) };
  },
  renderer(t) {
    const tok = t as unknown as { label: string; tokens: Tokens.Generic[] };
    footnoteEntry(renderState().footnotes, tok.label).html = this.parser.parseInline(tok.tokens);
    return "";
  },
};

const md = new Marked({ gfm: true, breaks: true, async: false });
md.use({
  extensions: [mathBlock, callout, footnoteDef, mathInline, {
    name: "footnoteRef", level: "inline",
    start(src: string) { const at = src.indexOf("[^"); return at < 0 ? undefined : at; },
    tokenizer(src: string) {
      const m = /^\[\^([^\]\n]{1,64})\]/.exec(src);
      if (!m) return;
      return { type: "footnoteRef", raw: m[0], label: m[1].trim() };
    },
    renderer(t) {
      const tok = t as unknown as { label: string };
      return renderFootnoteRef(renderState().footnotes, tok.label);
    },
  }, {
    name: "highlight", level: "inline",
    // `a == b` is a comparison, not a highlight: the markers may not touch a space or another `=`.
    start(src: string) { const at = src.indexOf("=="); return at < 0 ? undefined : at; },
    tokenizer(src: string) {
      const m = /^==(?![\s=])([^=\n]+?)(?<![\s=])==(?![\w=])/.exec(src);
      if (!m) return;
      return { type: "highlight", raw: m[0], tokens: this.lexer.inlineTokens(m[1]) };
    },
    renderer(t) {
      const tok = t as unknown as { tokens: Tokens.Generic[] };
      return `<mark>${this.parser.parseInline(tok.tokens)}</mark>`;
    },
  }, {
    name: "blockRef", level: "inline",
    start(src: string) { const at = src.indexOf("(("); return at < 0 ? undefined : at; },
    tokenizer(src: string) {
      const m = /^\(\(([^()\n]{1,64})\)\)/.exec(src);
      if (!m) return;
      const name = m[1].trim();
      if (!BLOCK_NAME.test(name)) return;
      return { type: "blockRef", raw: m[0], name };
    },
    renderer(t) {
      const tok = t as unknown as { name: string };
      // The label is the name that was written, not the text it points at: the referenced line may be a
      // thousand characters away, and a link that silently quotes it would read as prose nobody wrote.
      return `<a class="block-ref" href="#${blockId(tok.name)}">${esc(tok.name)}</a>`;
    },
  }, {
    name: "blockAnchor", level: "inline",
    start(src: string) { const at = src.indexOf("^"); return at < 0 ? undefined : at; },
    tokenizer(src: string, tokens: Tokens.Generic[]) {
      const m = /^\^([\p{L}\p{N}_-]{1,64})(?=[ \t]*(?:\n|$))/u.exec(src);
      if (!m) return;
      // `2^10` is a number, not an anchor: the marker has to begin its line or follow a space, which is
      // what the token before it says. Without this, any superscript at the end of a line became an id.
      const prev = tokens.at(-1);
      const before = prev && prev.type === "text" ? String(prev.raw ?? "") : "";
      // Either this is the first thing on the line, or the marker follows a space. `2^10` is a number and
      // stays text; `note ^abc` is an anchor.
      if (before && !/(?:^|\s)$/.test(before)) return;
      return { type: "blockAnchor", raw: m[0], name: m[1] };
    },
    renderer(t) {
      const tok = t as unknown as { name: string };
      return `<span class="block-anchor" id="${blockId(tok.name)}"></span>`;
    },
  }, {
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
      // The heading is carried beside the target, not folded into it: `data-wiki` is what the click handler
      // opens, and a target with `#section` glued on is a note that does not exist. The reader that scrolls
      // to the section (Editor's read container) reads the second attribute.
      const heading = tok.heading ? ` data-wiki-heading="${esc(tok.heading)}"` : "";
      return `<span class="wikilink${ok ? "" : " missing"}" role="link" tabindex="0" data-wiki="${esc(tok.target)}"${heading}>${esc(tok.label)}</span>`;
    },
  }],
  renderer: {
    /** A task item, with the words of the task as its checkbox's accessible name.
     *
     *  The box is drawn by `checkbox` before the item's text is parsed, so the name is added here, where the
     *  item is in hand: the label comes from the item's own text rather than from the rendered html, so a
     *  nested list's words cannot end up in the parent's name. */
    listitem(t: Tokens.ListItem) {
      const html = Renderer.prototype.listitem.call(this, t);
      if (!t.task) return html;
      const label = taskLabel(t.text ?? "");
      return label ? html.replace("<input", `<input aria-label="${esc(label)}"`) : html;
    },
    /** A task checkbox, with the offset of its own marker when this render asked for tickable ones.
     *
     *  The offset is taken from the queue `taskOffsets` filled, in the order the boxes are drawn, so a
     *  checkbox never has to be matched back to a line by its text. Without a live render there is no queue
     *  and the box is drawn the way it always was: `disabled`, with no offset on it. */
    checkbox(t: { checked?: boolean }) {
      const at = taskQueue && taskQueue.length ? taskQueue.shift() : null;
      const checked = t.checked ? ` checked=""` : "";
      if (at === null || at === undefined) return `<input${checked} disabled="" type="checkbox">`;
      return `<input${checked} type="checkbox" data-task="${at}">`;
    },
    html(t: Tokens.HTML | Tokens.Tag) { return esc(t.text); },
    heading(t: Tokens.Heading) {
      // The id is what `[[Note#Heading]]` and a block reference jump to, so it comes from the one slug
      // function in lib/anchors.ts. A repeated heading gets a counter rather than a duplicate id.
      const id = renderState().headingId(t.text ?? "");
      return `<h${t.depth} id="${esc(id)}">${this.parser.parseInline(t.tokens)}</h${t.depth}>\n`;
    },
    code(t: Tokens.Code) {
      const lang = classLanguage(t.lang || "");
      // The block leaves here as escaped text with the language it asked for. Colouring happens after the
      // note has painted (lib/highlight-hydrate.ts), so opening a code-heavy note never waits for a
      // grammar; the editor's textarea is never involved either way.
      const hl = isHighlightable(lang) ? "pending" : "settled";
      return `<pre data-hl="${hl}"><code${lang ? ` class="language-${lang}"` : ""}>${esc(t.text.replace(/\n$/, ""))}</code></pre>\n`;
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
  // The Obsidian-parity blocks (ADR-0026): a callout's box, its title and its body, the properties block
  // a note's frontmatter is drawn as, the footnote list, and the anchors a link can land on.
  "callout", "callout-title", "callout-body",
  "properties", "property", "property-key", "property-value", "property-item", "property-empty",
  "footnotes", "footnote-ref", "footnote-item", "footnote-back", "footnote-missing",
  "block-anchor", "block-ref",
  ...TOKEN_CLASSES,
];

/** A callout's type is part of its class (`callout-note`), and a note may name a type this build has never
 *  seen, so the type half is allowed by shape. The prefix is what keeps the pattern from matching anything
 *  but a callout. */
export const CALLOUT_CLASS = /^callout-[a-z][a-z0-9-]{0,23}$/;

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
const STYLE_VALUE_REFUSED = /url|expression|javascript|import|var\(|attr\(|\\/i;

/** A style value as a declaration list, or null. One declaration that is not on the caller's list drops the
 *  whole attribute, which is the safe direction: a formula loses some spacing and a diagram loses some
 *  colour, never a property nobody reviewed. Both callers below share this, so a value one of them refuses
 *  cannot get in through the other. */
function safeStyle(value: string, props: ReadonlySet<string>): string | null {
  const kept: string[] = [];
  for (const declaration of value.split(";")) {
    const text = declaration.trim();
    if (!text) continue;
    const colon = text.indexOf(":");
    if (colon < 0) return null;
    const prop = text.slice(0, colon).trim().toLowerCase();
    const val = text.slice(colon + 1).trim();
    if (!props.has(prop)) return null;
    if (!STYLE_VALUE.test(val)) return null;
    if (STYLE_VALUE_REFUSED.test(val)) return null;
    kept.push(`${prop}:${val}`);
  }
  return kept.length ? kept.join(";") : null;
}

/** A KaTeX style value, or null. */
export function safeMathStyle(value: string): string | null {
  return safeStyle(value, MATH_STYLE_PROPS);
}

/** A diagram is drawn by a library, and everything that makes it a diagram rather than a pile of shapes is
 *  in the attributes the hook below would otherwise strip: the classes that say what a shape is, the inline
 *  styles that colour and size it, the ids an arrowhead is referenced by, and the aria-* that tells a
 *  reader what it means. Mermaid sanitises its finished SVG with `DOMPurify.sanitize`, and in this app that
 *  call lands on this same instance (mermaid's core build imports dompurify as an external and Next
 *  resolves it to this copy), so the hook runs over every element of the diagram.
 *
 *  Inside an `<svg>`, and only there, the bargain is the one the hook already makes with KaTeX inside
 *  `.math`: the library's own vocabulary is kept by shape instead of by name. This cannot widen what a note
 *  may carry. A note's raw HTML is escaped as text by the renderer, and `svg` is on the forbidden list, so
 *  the only SVG this instance ever sanitises is one a diagram library built and then asked to have cleaned.
 */
export const DIAGRAM_CLASS = /^[A-Za-z][A-Za-z0-9_-]{0,40}$/;

/** A diagram names its own parts so it can point at them: `marker-end="url(#id)"` is how an arrow gets its
 *  head. Mermaid builds those ids from its own diagram id and its counters, so they are long, dotted and
 *  dashed, and they are the only ids an SVG needs. */
export const DIAGRAM_ID = /^[A-Za-z][A-Za-z0-9_.:-]{0,80}$/;

/** The CSS properties a diagram sets inline: a shape's fill and stroke, a label's font and alignment, and
 *  the sizing mermaid puts on the root. Reviewed, like `ALLOWED_CLASSES`, and separate from KaTeX's list
 *  because the two vocabularies do not overlap: a formula never sets `fill`, a diagram never sets
 *  `vertical-align`. */
export const DIAGRAM_STYLE_PROPS = new Set([
  "fill", "fill-opacity", "fill-rule", "stroke", "stroke-width", "stroke-opacity", "stroke-dasharray",
  "stroke-dashoffset", "stroke-linecap", "stroke-linejoin", "stroke-miterlimit",
  "color", "opacity", "paint-order", "shape-rendering",
  "font-family", "font-size", "font-weight", "font-style", "line-height", "letter-spacing", "text-align",
  "text-anchor", "dominant-baseline", "white-space", "word-break", "overflow-wrap",
  "display", "visibility", "overflow", "width", "height", "min-width", "max-width", "padding", "margin",
]);

/** A diagram's inline style, or null. Same value check as a formula's, so `url(`, `expression` and a
 *  backslash are refused in both, over the diagram's own property list. */
export function safeDiagramStyle(value: string): string | null {
  return safeStyle(value, DIAGRAM_STYLE_PROPS);
}

const LANGUAGE_CLASS = /^language-[\w-]{1,30}$/;

const TAGS = ["div", "p", "br", "hr", "h1", "h2", "h3", "h4", "h5", "h6", "ul", "ol", "li", "blockquote", "pre", "code", "em", "strong", "del", "mark", "sup", "details", "summary", "a", "span", "table", "thead", "tbody", "tr", "th", "td", "input", "img"];
// `style` and the two aria attributes are here for one element only, the formula wrapper and KaTeX's own
// spans inside it; the hook below removes them everywhere else. `dir` is here for the embed elements, and
// the hook is what keeps it there. `id` is here for the anchors a link lands on (a heading, a block
// reference, a footnote), and the hook is what keeps it to those.
const ATTRS = ["href", "title", "class", "data-wiki", "id", "open", "type", "checked", "disabled", "align", "start", "role", "tabindex", "src", "alt", "download", "style", "aria-label", "aria-hidden", "dir"];

/** The only elements that may carry `dir`: the embed box, its caption, its body and the line the app writes
 *  itself (a refusal, or "not written yet"). `dir` is what lets an Arabic note embedded in an English one
 *  read in its own direction, and nothing else in a rendered note has a reason to set one. */
const DIR_OK = /^(embed|embed-caption|embed-body|embed-note)$/;

const SVG_NS = "http://www.w3.org/2000/svg";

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
    // A diagram's elements are in the SVG namespace, and a label inside one is XHTML inside a
    // <foreignObject>, so the namespace alone does not cover the labels: walk up when it is not an SVG
    // element. Cached per element for the same reason as inMath().
    let inSvgCache: boolean | null = null;
    const inSvg = () => (inSvgCache ??= el.namespaceURI === SVG_NS || el.closest("svg") !== null);
    if (el.hasAttribute("class")) {
      const keep = (el.getAttribute("class") || "").split(/\s+/).filter((c) => ALLOWED_CLASSES.includes(c) || LANGUAGE_CLASS.test(c) || CALLOUT_CLASS.test(c) || (inMath() && MATH_CLASS.test(c)) || (inSvg() && DIAGRAM_CLASS.test(c)));
      keep.length ? el.setAttribute("class", keep.join(" ")) : el.removeAttribute("class");
    }
    if (el.hasAttribute("style")) {
      const raw = el.getAttribute("style") || "";
      const safe = inMath() ? safeMathStyle(raw) : inSvg() ? safeDiagramStyle(raw) : null;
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
      // A jump inside the note itself: a footnote's reference or a block reference. It is not a link out,
      // so it opens nothing new and needs no rel.
      if (href.startsWith("#")) return;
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
      // A box is tickable only where a click can be written back: a live render, on a box that carries the
      // offset of its marker, outside an embed (whose marker belongs to another note - ADR-0022). Every
      // other box stays disabled, because a box that looks live and does nothing is worse than an honest
      // disabled one.
      const live = tasksLive && el.hasAttribute("data-task") && el.closest(".embed") === null;
      if (live) el.removeAttribute("disabled");
      else el.setAttribute("disabled", "");
    }
    // An id is an anchor a link lands on. Only the elements this renderer gives one may keep it, and only
    // in the shape it produces, so a note cannot name an id the app's own markup already uses.
    if (el.hasAttribute("id")) {
      const id = el.getAttribute("id") || "";
      const anchorable =
        /^H[1-6]$/.test(tag) ||
        (tag === "SPAN" && el.classList.contains("block-anchor")) ||
        (tag === "SUP" && el.classList.contains("footnote-ref")) ||
        (tag === "LI" && el.classList.contains("footnote-item"));
      // A diagram's ids are how it points at itself (see DIAGRAM_ID); they are kept by shape, inside an
      // <svg> only, which is a path a note's own markup cannot reach.
      if (!((anchorable && ANCHOR_ID.test(id)) || (inSvg() && DIAGRAM_ID.test(id)))) el.removeAttribute("id");
    }
    // `dir` is allowed through only for the embed elements that need it (see DIR_OK), so a direction
    // cannot be set on anything else in a note.
    if (el.hasAttribute("dir") && !Array.from(el.classList).some((c) => DIR_OK.test(c))) el.removeAttribute("dir");
    // data-* attributes are allowed through DOMPurify only so that the wiki link target and a formula's
    // pending LaTeX survive; every other one is removed.
    const isMathSpan = tag === "SPAN" && el.classList.contains("math");
    const keepData = (name: string) =>
      inSvg() ||
      (tag === "INPUT" && name === "data-task") ||
      (tag === "SPAN" && (name === "data-wiki" || name === "data-wiki-heading") && el.classList.contains("wikilink")) ||
      (isMathSpan && (name === "data-tex" || name === "data-display")) ||
      (tag === "PRE" && name === "data-hl") ||
      (tag === "DIV" && name === "data-callout" && el.classList.contains("callout"));
    for (const name of el.getAttributeNames()) {
      if (name.startsWith("data-") && !keepData(name)) {
        el.removeAttribute(name);
      }
    }
    const isWiki = tag === "SPAN" && el.hasAttribute("data-wiki") && el.classList.contains("wikilink");
    const isMath = tag === "SPAN" && el.classList.contains("math");
    if (!isWiki && !isMath) {
      el.removeAttribute("data-wiki");
      // A diagram's shapes are announced through role and aria-*. `tabindex` stays out even there: a
      // focusable node inside a rendered note is an interaction surface this change does not open.
      if (!inSvg()) el.removeAttribute("role");
      el.removeAttribute("tabindex");
    }
    // The formula's own label is what a screen reader reads; the glyphs KaTeX draws beside it are hidden
    // from it. Both attributes only survive inside the wrapper this renderer produced.
    for (const name of el.getAttributeNames()) {
      if (!name.toLowerCase().startsWith("aria-")) continue;
      // An input has no text of its own, so its label is the only name a reader can announce: a task
      // checkbox carries the words of its task. Nothing else outside a formula may set one.
      const keepLabel = name === "aria-label" && (isMath || tag === "INPUT");
      const keepHidden = name === "aria-hidden" && inMath();
      // Inside a diagram every aria-* is the library describing one of its own shapes.
      if (!keepLabel && !keepHidden && !inSvg()) el.removeAttribute(name);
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

export type RenderOptions = {
  /** Where this content starts in the note it was cut from, for a note drawn in parts: `data-task` carries
   *  an offset into the whole note, and a chunk that numbered from its own first character would point at
   *  the wrong marker. */
  charOffset?: number;
  /** `live` lets a task checkbox be ticked. Only the note's own reader asks for it, because only there is a
   *  handler that writes the marker back; an AI answer, an embed and every other render get `inert`, which
   *  is also the default. */
  tasks?: "live" | "inert";
  /** The app-tracked basics of the note being drawn: when it was created and last edited, and its creator
   *  once a note can have one. Only the note's own reader passes them. An AI answer, a merge preview or an
   *  embedded note has no note of its own behind it, so it gets no such rows. */
  basics?: Basics;
};

export function renderMarkdown(content: string, notes: Note[], options: RenderOptions = {}): string {
  hook();
  ctx = notes;
  // An embed renders its target through this same function, so the outermost call is where a render pass
  // begins: the cycle stack and the character budget in lib/embed.ts belong to it, and the nested calls
  // share them. The output is still a pure function of (text, notes) - the pass is reset on every call.
  const end = beginRender(content);
  // `mathOff`, `state` and the footnote list are module state the tokenizers and renderers read while
  // parsing, and a nested render happens in the middle of the parent's parse: without this, an embed of a
  // dollar-heavy note would switch math off for the rest of the note around it, and an embedded note's
  // footnotes would land in the host's list.
  const outerMathOff = mathOff;
  const outerState = state;
  const outerQueue = taskQueue;
  const outerLive = tasksLive;
  try {
    // The frontmatter block is the note's properties, not its body. It is drawn as a block of its own and
    // never parsed as prose: a `---` under a line of text is a setext heading, which is how `title: Hi`
    // used to come out as an <h2>. Comments are blanked rather than removed so every offset in the text
    // that is parsed is still the offset of the same character in the note.
    const front = parseFrontmatter(content);
    const text = maskComments(front ? front.body : content);
    mathOff = tooManyDollars(text);
    state = { footnotes: createFootnoteState(), headingId: headingIdFactory() };
    // Lexed once and parsed from those tokens rather than through `md.parse`, because the task offsets
    // have to be attached to the very tokens the renderer will see. The output is identical: marked's own
    // `parse` is `parser.parse(lexer(src))`.
    const tokens = md.lexer(text) as Tokens.Generic[];
    tasksLive = options.tasks === "live";
    taskQueue = tasksLive ? taskOffsets(tokens, text, (options.charOffset ?? 0) + (front ? front.bodyStart : 0)) : null;
    const html = md.parser(tokens) as string;
    // The colour is the one property that is not a row: it is picked from the palette, and a note that shows
    // "color 68" above its text is showing an implementation detail. Everything else he typed still shows.
    // The two stamps the app keeps itself sit above them, computed from the note record rather than read
    // out of the note, so the block can show them without a single character of the text changing.
    const own = front ? front.properties.filter((property) => !isColourKey(property.key)) : [];
    const shown = [...(options.basics ? basicProperties(options.basics, own.map((property) => property.key)) : []), ...own];
    const out = (shown.length ? renderProperties(shown) : "") + html + renderFootnoteList(state.footnotes);
    return DOMPurify.sanitize(out, {
      ALLOWED_TAGS: TAGS, ALLOWED_ATTR: ATTRS, ALLOW_DATA_ATTR: true, ALLOW_ARIA_ATTR: true,
      // DOMPurify checks every allowed attribute's value against ALLOWED_URI_REGEXP unless the attribute is
      // on this list. That check is right for a URL and wrong for an enumerated value: it is what dropped
      // `align="left"` (losing table alignment) and `start="3"` (an ordered list restarting at 1). Every
      // attribute the renderer emits that is not a URL belongs here, and the URL attributes stay checked.
      ADD_URI_SAFE_ATTR: ["dir", "align", "start", "tabindex", "open"],
      // `#` is a jump inside the note (a footnote, a block reference), not a scheme: a fragment link
      // cannot leave the page or run anything.
      ALLOWED_URI_REGEXP: /^(?:https?:|mailto:|blob:|#)/i, FORBID_ATTR: ["name"], FORBID_TAGS: ["style", "script", "form", "iframe", "svg", "math"],
    });
  } finally {
    mathOff = outerMathOff;
    state = outerState;
    taskQueue = outerQueue;
    tasksLive = outerLive;
    end();
  }
}
