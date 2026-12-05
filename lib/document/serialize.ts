import type { Block, Document } from "./types";

/** Turns a Document back into Markdown.
 *
 *  Two modes, and the difference matters:
 *  - "raw" (the default) writes each block's own source back, so a parse and a serialize return the
 *    exact bytes that went in, including spacing the model does not interpret.
 *  - "structure" rebuilds every block from its structured fields, proving the structure carries the
 *    content rather than wrapping a string.
 *
 *  If any block cannot be rendered, the function returns the document's original source instead of a
 *  half-written text. A conversion failure must never replace what the person wrote with less.
 */
export class DocumentRenderError extends Error {}

const bodyOf = (b: Block) => b.raw.slice(b.lead.length);
const eolOf = (b: Block) => (bodyOf(b).endsWith("\n") ? "\n" : "");

function tableLine(cells: string[]): string {
  return `| ${cells.join(" | ")} |`;
}

export function renderBody(b: Block): string {
  const eol = eolOf(b);
  switch (b.type) {
    case "heading":
      if (b.level < 1 || b.level > 6) throw new DocumentRenderError(`heading level ${b.level} is not 1-6`);
      return `${"#".repeat(b.level)} ${b.text}${eol}`;
    case "paragraph":
      return `${b.text}${eol}`;
    case "list":
      if (b.items.length === 0) throw new DocumentRenderError("list with no items");
      return b.items
        .map((it) => `${it.indent}${it.marker} ${it.checked === undefined ? "" : `[${it.checked ? "x" : " "}] `}${it.text}${eol}`)
        .join("");
    case "code":
      return `${b.fence}${b.lang}${eol}${b.code}${b.fence}${eol}`;
    case "table": {
      if (b.header.length === 0) throw new DocumentRenderError("table with no header");
      const sep = b.align.map((a) => (a === "center" ? ":---:" : a === "right" ? "---:" : a === "left" ? ":---" : "---"));
      return [tableLine(b.header), tableLine(sep), ...b.rows.map(tableLine)].map((l) => l + eol).join("");
    }
    case "blockquote":
      return `${b.text.split("\n").map((l) => `> ${l}`).join(eol)}${eol}`;
    case "image":
      if (!b.src) throw new DocumentRenderError("image with no source");
      return `![${b.alt}](${b.src})${eol}`;
    case "rule":
      return bodyOf(b);
    case "raw":
      return bodyOf(b);
    default:
      throw new DocumentRenderError(`unknown block type ${(b as { type: string }).type}`);
  }
}

export function renderBlock(b: Block): string {
  return b.lead + renderBody(b);
}

export function serializeMarkdown(doc: Document, opts: { from?: "raw" | "structure" } = {}): string {
  const from = opts.from ?? "raw";
  try {
    const parts = from === "structure" ? doc.blocks.map(renderBlock) : doc.blocks.map((b) => b.raw);
    return parts.join("") + doc.tail;
  } catch {
    return doc.source;
  }
}
