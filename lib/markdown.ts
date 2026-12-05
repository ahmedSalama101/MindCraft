import { Marked, type Tokens } from "marked";
import DOMPurify from "dompurify";
import { Note, findByTitle } from "./notes";
import { urlFor } from "./attachments";
import { linkAtStart } from "./links";

const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&#39;");

let ctx: Note[] = [];

/**
 * Raw HTML in markdown is never rendered (it is shown as text), remote images are never rendered
 * (they would let a note or a model answer leak data through image URLs), and wiki links are
 * produced by a tokenizer, not by string substitution. The only image that can render is a file
 * stored on this device, referenced as `attach:<id>`, which becomes a blob: URL we created ourselves.
 */
const md = new Marked({ gfm: true, breaks: true, async: false });
md.use({
  extensions: [{
    name: "wikilink", level: "inline",
    start(src: string) { return src.indexOf("[["); },
    tokenizer(src: string) {
      // the grammar is lib/links.ts and only lib/links.ts; a second expression here is how the reader
      // and the backlinks drifted apart before
      const l = linkAtStart(src);
      if (l) return { type: "wikilink", raw: l.raw, target: l.target, label: l.label };
    },
    renderer(t) {
      const tok = t as unknown as { target: string; label: string };
      const ok = !!findByTitle(ctx, tok.target);
      return `<span class="wikilink${ok ? "" : " missing"}" role="link" tabindex="0" data-wiki="${esc(tok.target)}">${esc(tok.label)}</span>`;
    },
  }],
  renderer: {
    html(t: Tokens.HTML | Tokens.Tag) { return esc(t.text); },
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

const TAGS = ["p", "br", "hr", "h1", "h2", "h3", "h4", "h5", "h6", "ul", "ol", "li", "blockquote", "pre", "code", "em", "strong", "del", "a", "span", "table", "thead", "tbody", "tr", "th", "td", "input", "img"];
const ATTRS = ["href", "title", "class", "data-wiki", "type", "checked", "disabled", "align", "start", "role", "tabindex", "src", "alt", "download"];
const CLASS_OK = /^(wikilink|missing|language-[\w-]{1,30}|attach-img|attach-missing)$/;

let hooked = false;
function hook() {
  if (hooked || typeof window === "undefined") return;
  hooked = true;
  DOMPurify.addHook("afterSanitizeAttributes", (node) => {
    const el = node as Element;
    const tag = el.tagName;
    if (el.hasAttribute("class")) {
      const keep = (el.getAttribute("class") || "").split(/\s+/).filter((c) => CLASS_OK.test(c));
      keep.length ? el.setAttribute("class", keep.join(" ")) : el.removeAttribute("class");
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
    // data-* attributes are allowed through DOMPurify only so that the wiki link target survives; every
    // one of them is then removed except `data-wiki` on a span this renderer produced.
    for (const name of el.getAttributeNames()) {
      if (name.startsWith("data-") && !(tag === "SPAN" && name === "data-wiki" && el.classList.contains("wikilink"))) {
        el.removeAttribute(name);
      }
    }
    if (tag !== "SPAN" || !el.hasAttribute("data-wiki")) {
      el.removeAttribute("data-wiki");
      el.removeAttribute("role");
      el.removeAttribute("tabindex");
    }
  });
}

export function renderMarkdown(content: string, notes: Note[]): string {
  hook();
  ctx = notes;
  const html = md.parse(content.slice(0, 500_000)) as string;
  return DOMPurify.sanitize(html, {
    ALLOWED_TAGS: TAGS, ALLOWED_ATTR: ATTRS, ALLOW_DATA_ATTR: true, ALLOW_ARIA_ATTR: false,
    ALLOWED_URI_REGEXP: /^(?:https?:|mailto:|blob:)/i, FORBID_ATTR: ["style", "id", "name"], FORBID_TAGS: ["style", "script", "form", "iframe", "svg", "math"],
  });
}
