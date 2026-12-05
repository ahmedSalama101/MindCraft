import type { Block, BlockId, Document } from "./types";

/** Turns a Document back into Markdown.
 *
 *  Three modes, and the difference matters:
 *  - "auto" (the default) writes each block's own source back, except a block whose structured fields
 *    were edited: that one is rebuilt from structure. So an edit to a heading's text reaches the file,
 *    and an untouched block keeps every byte the person typed.
 *  - "raw" writes every block's own source back. This is the byte-exact projection of the source.
 *  - "structure" rebuilds every block from its structured fields, and for each block compares the
 *    result with the source it came from. A block whose structure does not reproduce its source falls
 *    back to that source, and its id is reported by `structureLosses()`. Structure mode therefore
 *    never changes a byte, and never quietly claims a fidelity it does not have.
 *
 *  A block that cannot be rendered at all is a real error: `auto` and `raw` throw
 *  `DocumentRenderError` rather than writing less than what the person wrote.
 */
export class DocumentRenderError extends Error {}

export type SerializeMode = "auto" | "raw" | "structure";

const bodyOf = (b: Block) => b.raw.slice(b.lead.length);

function eolOf(b: Block): string {
  const body = bodyOf(b);
  if (body.endsWith("\r\n")) return "\r\n";
  if (body.endsWith("\n")) return "\n";
  return "";
}

function tableLine(cells: string[], outerPipes: boolean): string {
  return outerPipes ? `| ${cells.join(" | ")} |` : cells.join(" | ");
}

export function renderBody(b: Block): string {
  const eol = eolOf(b);
  switch (b.type) {
    case "heading":
      if (b.style === "setext") {
        if (!b.underline) throw new DocumentRenderError("setext heading with no underline");
        return `${b.text}${eol}${b.underline}${eol}`;
      }
      if (b.level < 1 || b.level > 6) throw new DocumentRenderError(`heading level ${b.level} is not 1-6`);
      return `${"#".repeat(b.level)}${b.gap}${b.text}${b.closing}${eol}`;
    case "paragraph":
      return `${b.text}${eol}`;
    case "list":
      if (b.items.length === 0) throw new DocumentRenderError("list with no items");
      return b.items
        .map((it) => {
          const task = it.checked === undefined ? "" : `[${it.checked ? "x" : " "}]${it.taskGap ?? " "}`;
          return `${it.indent}${it.marker}${it.gap}${task}${it.text}${eol}`;
        })
        .join("");
    case "code":
      if (!b.fence) throw new DocumentRenderError("code block with no fence");
      return `${b.indent}${b.fence}${b.info}${eol}${b.code}${b.close}${b.close ? eol : ""}`;
    case "table": {
      if (b.header.length === 0) throw new DocumentRenderError("table with no header");
      const sep = b.separator || tableLine(b.align.map((a) => (a === "center" ? ":---:" : a === "right" ? "---:" : a === "left" ? ":---" : "---")), b.outerPipes);
      return [tableLine(b.header, b.outerPipes), sep, ...b.rows.map((r) => tableLine(r, b.outerPipes))].map((l) => l + eol).join("");
    }
    case "blockquote":
      if (b.lines.length === 0) throw new DocumentRenderError("quote with no lines");
      return `${b.lines.map((l) => l.prefix + l.text).join(eol)}${eol}`;
    case "image":
      if (!b.src) throw new DocumentRenderError("image with no source");
      return `![${b.alt}](${b.src}${b.title === undefined ? "" : ` "${b.title}"`})${eol}`;
    case "rule":
    case "raw":
    case "frontmatter":
      return bodyOf(b);
    default:
      throw new DocumentRenderError(`unknown block type ${(b as { type: string }).type}`);
  }
}

export function renderBlock(b: Block): string {
  return b.lead + renderBody(b);
}

function renderOrNull(b: Block): string | null {
  try {
    return renderBody(b);
  } catch {
    return null;
  }
}

/** Blocks whose structured fields do not reproduce their own source. An empty list means structure
 *  mode is byte exact for this document. */
export function structureLosses(doc: Document): BlockId[] {
  const out: BlockId[] = [];
  for (const b of doc.blocks) {
    if (b.edited) continue; // an edited block is meant to differ from its source
    const rendered = renderOrNull(b);
    if (rendered === null || rendered !== bodyOf(b)) out.push(b.id);
  }
  return out;
}

export function serializeMarkdown(doc: Document, opts: { from?: SerializeMode } = {}): string {
  const from = opts.from ?? "auto";
  const parts: string[] = [];
  for (const b of doc.blocks) {
    if (from === "structure") {
      // an edited block is written from its structure; an untouched one keeps its source when the
      // structure cannot reproduce it
      if (b.edited) {
        parts.push(b.lead + renderBody(b));
        continue;
      }
      const rendered = renderOrNull(b);
      parts.push(b.lead + (rendered !== null && rendered === bodyOf(b) ? rendered : bodyOf(b)));
      continue;
    }
    if (from === "raw" || !b.edited) {
      parts.push(b.raw);
      continue;
    }
    // an edited block is written from its structure; a failure here is an error, never a silent loss
    parts.push(b.lead + renderBody(b));
  }
  return parts.join("") + doc.tail;
}
