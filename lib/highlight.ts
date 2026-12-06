/** Syntax highlighting for fenced code blocks, in the reader only.
 *
 *  The editor's textarea is never highlighted: the typing path stays plain text, so nothing here runs
 *  while a person types.
 *
 *  Prism's grammars through `refractor` (the ESM wrapper), not `prismjs` itself: prismjs' language files
 *  read a global `Prism`, and the global is only set on `window`, so importing them during Next's
 *  prerender (Node) throws. `refractor/core` + one module per language has no globals, and the same
 *  import order works in the browser and on the server. The tree it returns is walked here and rendered
 *  with this app's own class names (TOKEN_CLASSES), so the sanitiser's allowlist is a short reviewed
 *  list rather than every class Prism can emit.
 *
 *  Every path returns a string and never throws: a block that cannot be highlighted is escaped text, and
 *  a block over MAX_HIGHLIGHT_CHARS is escaped text too. That cap is a size, not a clock, so the output
 *  stays a pure function of the note's text.
 */
import { refractor } from "refractor/core";

const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&#39;");

/** The languages a fenced block can ask for. Aliases map onto the grammar that renders them; a block in
 *  any other language is shown as escaped text with its own `language-…` class, exactly as before. */
const ALIASES: Record<string, string> = {
  javascript: "javascript", js: "javascript", jsx: "javascript", mjs: "javascript", cjs: "javascript", node: "javascript",
  typescript: "typescript", ts: "typescript", tsx: "typescript",
  json: "json", jsonc: "json", geojson: "json",
  bash: "bash", sh: "bash", shell: "bash", zsh: "bash", console: "bash",
  python: "python", py: "python",
  css: "css",
  html: "markup", xml: "markup", svg: "markup", htm: "markup", xhtml: "markup",
  markdown: "markdown", md: "markdown",
  yaml: "yaml", yml: "yaml",
  sql: "sql", postgres: "sql", postgresql: "sql",
  diff: "diff", patch: "diff",
};

/** One dynamic import per grammar, so a note pays only for the languages it actually uses. Prism's
 *  grammars through `refractor` (the ESM wrapper), not `prismjs` itself: prismjs' language files read a
 *  global `Prism` that is only set on `window`, so importing them during Next's prerender throws.
 *  `refractor/core` plus one module per language has no globals and works in the browser and on the
 *  server. */
const LOADERS: Record<string, () => Promise<{ default: unknown }>> = {
  javascript: () => import("refractor/javascript"),
  typescript: () => import("refractor/typescript"),
  json: () => import("refractor/json"),
  bash: () => import("refractor/bash"),
  python: () => import("refractor/python"),
  css: () => import("refractor/css"),
  markup: () => import("refractor/markup"),
  markdown: () => import("refractor/markdown"),
  yaml: () => import("refractor/yaml"),
  sql: () => import("refractor/sql"),
  diff: () => import("refractor/diff"),
};

const registered = new Set<string>();

/** Loads and registers the grammar for a language name, once per page. False when the fence asked for a
 *  language this app does not carry, or when its chunk could not be fetched. */
async function ensureGrammar(name: string): Promise<boolean> {
  const grammar = ALIASES[name];
  if (!grammar) return false;
  if (registered.has(grammar)) return true;
  try {
    const mod = await LOADERS[grammar]();
    refractor.register(mod.default as never);
    registered.add(grammar);
    return true;
  } catch {
    return false;
  }
}

/** Whether a fence's language is one this app can colour at all, without loading anything. */
export function isHighlightable(lang: string): boolean {
  return Boolean(ALIASES[classLanguage(lang)]);
}

/** The class names this app paints. The sanitiser allows exactly these and nothing else, so adding a
 *  language feature is a deliberate edit here and in app/globals.css, not a new class arriving from a
 *  library. */
export const TOKEN_CLASSES = [
  "tok-comment",
  "tok-keyword",
  "tok-string",
  "tok-number",
  "tok-function",
  "tok-type",
  "tok-tag",
  "tok-attr",
  "tok-operator",
  "tok-punct",
  "tok-meta",
  "tok-regex",
  "tok-deleted",
  "tok-inserted",
  "tok-strong",
  "tok-em",
  "tok-url",
] as const;

/** Prism's token type to one of the classes above. A type that is not here carries no class: the text is
 *  still escaped and shown, it just has no colour of its own. */
const CLASS_FOR: Record<string, string> = {
  comment: "tok-comment", prolog: "tok-comment", doctype: "tok-meta", cdata: "tok-meta", coord: "tok-meta",
  keyword: "tok-keyword", important: "tok-keyword", atrule: "tok-keyword", directive: "tok-keyword", rule: "tok-keyword",
  string: "tok-string", char: "tok-string", "attr-value": "tok-string",
  url: "tok-url", link: "tok-url",
  number: "tok-number", boolean: "tok-number", constant: "tok-number", symbol: "tok-number", literal: "tok-number", anchor: "tok-number",
  function: "tok-function", title: "tok-function", selector: "tok-function",
  "class-name": "tok-type", builtin: "tok-type", namespace: "tok-type",
  tag: "tok-tag", "selector-tag": "tok-tag",
  "attr-name": "tok-attr", property: "tok-attr", key: "tok-attr", variable: "tok-attr", parameter: "tok-attr",
  "literal-property": "tok-attr", "selector-class": "tok-attr", "selector-id": "tok-attr", "template-variable": "tok-attr",
  operator: "tok-operator", entity: "tok-operator",
  punctuation: "tok-punct",
  meta: "tok-meta", "template-tag": "tok-meta",
  regex: "tok-regex",
  deleted: "tok-deleted", inserted: "tok-inserted",
  bold: "tok-strong", italic: "tok-em",
};

/** A block larger than this is escaped, not highlighted. 20,000 characters is far past the point where a
 *  person reads a fence on screen, and it bounds the work one hostile note can ask for. */
export const MAX_HIGHLIGHT_CHARS = 20_000;

type HastNode = {
  type: string;
  value?: string;
  tagName?: string;
  properties?: { className?: unknown } | null;
  children?: HastNode[];
};

/** The hast tree as HTML, with this app's classes and every text node escaped. */
function toHtml(nodes: HastNode[] | undefined): string {
  let out = "";
  for (const node of nodes ?? []) {
    if (node.type === "text") {
      out += esc(node.value ?? "");
      continue;
    }
    if (node.type !== "element") continue;
    const inner = toHtml(node.children);
    const names = Array.isArray(node.properties?.className) ? node.properties?.className : [];
    // One class per token: Prism reports a token's type and its alias separately, and both can land on
    // the same bucket.
    const classes = Array.from(new Set(names.map((n) => CLASS_FOR[String(n)]).filter((c): c is string => Boolean(c))));
    out += classes.length ? `<span class="${classes.join(" ")}">${inner}</span>` : inner;
  }
  return out;
}

/** The language name to put in the block's class, or "" when the block asked for no language. */
export function classLanguage(lang: string): string {
  const first = (lang || "").trim().split(/\s+/)[0]?.toLowerCase() ?? "";
  return /^[a-z0-9][a-z0-9_-]{0,19}$/.test(first) ? first : "";
}

/** Highlights one fenced block, loading its grammar on demand. Returns the HTML for the inside of
 *  `<code>` and the language name the class should carry. Unknown languages, oversized blocks and a
 *  grammar that will not load come back as escaped text, so the reader always sees the code. */
export async function highlightCode(code: string, lang: string): Promise<{ html: string; lang: string }> {
  const name = classLanguage(lang);
  if (code.length > MAX_HIGHLIGHT_CHARS) return { html: esc(code), lang: name };
  if (!(await ensureGrammar(name))) return { html: esc(code), lang: name };
  try {
    const tree = refractor.highlight(code, ALIASES[name]) as unknown as HastNode;
    return { html: toHtml(tree.children), lang: name };
  } catch {
    // A grammar that throws on one block must not take the note down with it.
    return { html: esc(code), lang: name };
  }
}
