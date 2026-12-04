import { Marked, type Tokens } from "marked";
import DOMPurify from "dompurify";
import { Note, findByTitle } from "./notes";

const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&#39;");

let ctx: Note[] = [];

/**
 * Raw HTML in markdown is never rendered (it is shown as text), images are never rendered
 * (they would let a note or a model answer leak data through image URLs), and wiki links
 * are produced by a tokenizer, not by string substitution.
 */
const md = new Marked({ gfm: true, breaks: true, async: false });
md.use({
  extensions: [{
    name: "wikilink", level: "inline",
    start(src: string) { return src.indexOf("[["); },
    tokenizer(src: string) {
      const m = /^\[\[([^\]|#\n]+)(?:#[^\]|\n]*)?(?:\|([^\]\n]+))?\]\]/.exec(src);
      if (m) return { type: "wikilink", raw: m[0], target: m[1].trim(), label: (m[2] || m[1]).trim() };
    },
    renderer(t) {
      const tok = t as unknown as { target: string; label: string };
      const ok = !!findByTitle(ctx, tok.target);
      return `<span class="wikilink${ok ? "" : " missing"}" role="link" tabindex="0" data-wiki="${esc(tok.target)}">${esc(tok.label)}</span>`;
    },
  }],
  renderer: {
    html(t: Tokens.HTML | Tokens.Tag) { return esc(t.text); },
    image(t: Tokens.Image) { return esc(t.text || ""); },
  },
});

const TAGS = ["p", "br", "hr", "h1", "h2", "h3", "h4", "h5", "h6", "ul", "ol", "li", "blockquote", "pre", "code", "em", "strong", "del", "a", "span", "table", "thead", "tbody", "tr", "th", "td", "input"];
const ATTRS = ["href", "title", "class", "data-wiki", "type", "checked", "disabled", "align", "start", "role", "tabindex"];
const CLASS_OK = /^(wikilink|missing|language-[\w-]{1,30})$/;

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
    if (tag === "A") {
      if (!el.getAttribute("href")) { el.replaceWith(...Array.from(el.childNodes)); return; }
      el.setAttribute("target", "_blank");
      el.setAttribute("rel", "noopener noreferrer nofollow");
    }
    if (tag === "INPUT") {
      if (el.getAttribute("type") !== "checkbox") { el.remove(); return; }
      el.setAttribute("disabled", "");
    }
    if (tag === "SPAN") {
      if (el.hasAttribute("data-wiki") && !el.classList.contains("wikilink")) el.removeAttribute("data-wiki");
      if (!el.hasAttribute("data-wiki")) { el.removeAttribute("role"); el.removeAttribute("tabindex"); }
    }
    if (tag !== "SPAN") { el.removeAttribute("data-wiki"); el.removeAttribute("role"); el.removeAttribute("tabindex"); }
  });
}

export function renderMarkdown(content: string, notes: Note[]): string {
  hook();
  ctx = notes;
  const html = md.parse(content.slice(0, 500_000)) as string;
  return DOMPurify.sanitize(html, {
    ALLOWED_TAGS: TAGS, ALLOWED_ATTR: ATTRS, ALLOW_DATA_ATTR: false, ALLOW_ARIA_ATTR: false,
    ALLOWED_URI_REGEXP: /^(?:https?:|mailto:)/i, FORBID_ATTR: ["style", "id", "name"], FORBID_TAGS: ["style", "script", "img", "form", "iframe", "svg", "math"],
  });
}
