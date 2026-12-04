import { marked } from "marked";
import DOMPurify from "dompurify";
import { LINK_RE, Note, findByTitle } from "./notes";

const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

export function renderMarkdown(content: string, notes: Note[]): string {
  // keep fenced code untouched when rewriting wiki links
  const parts = content.split(/(```[\s\S]*?```)/g);
  const withLinks = parts
    .map((p, i) =>
      i % 2 === 1
        ? p
        : p.replace(LINK_RE, (_m, target: string, alias?: string) => {
            const exists = !!findByTitle(notes, target);
            return `<a href="#" data-wiki="${esc(target.trim())}" class="wikilink${exists ? "" : " missing"}">${esc((alias || target).trim())}</a>`;
          }),
    )
    .join("");
  const html = marked.parse(withLinks, { gfm: true, breaks: true, async: false }) as string;
  return DOMPurify.sanitize(html, { ADD_ATTR: ["data-wiki"] });
}
