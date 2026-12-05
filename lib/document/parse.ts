import { DOCUMENT_SCHEMA_VERSION, type Block, type Document, type ListItem } from "./types";

/** Parses Markdown into a Document. It never throws and never discards text: anything it does not
 *  understand becomes a raw block holding the original characters, and an internal failure returns
 *  the whole input as one raw block. Callers can always serialize what they passed in. */

const BLANK = /^[ \t]*$/;
const HEADING = /^(#{1,6})[ \t]+(.*?)[ \t]*#*[ \t]*$/;
const FENCE = /^[ \t]*(`{3,}|~{3,})[ \t]*([^`]*)$/;
const RULE = /^[ \t]*([-*_])(?:[ \t]*\1){2,}[ \t]*$/;
const LIST_ITEM = /^([ \t]*)([-*+]|\d{1,9}[.)])[ \t]+(.*)$/;
const TASK = /^\[([ xX])\][ \t]+(.*)$/;
const TABLE_SEP = /^[ \t]*\|?[ \t]*:?-{1,}:?[ \t]*(\|[ \t]*:?-{1,}:?[ \t]*)*\|?[ \t]*$/;
const IMAGE = /^[ \t]*!\[([^\]]*)\]\(([^)\s]+)(?:[ \t]+"[^"]*")?\)[ \t]*$/;

/** Splits text into lines that keep their own endings, so joining them reproduces the input. */
export function splitLines(text: string): string[] {
  const out: string[] = [];
  let i = 0;
  while (i < text.length) {
    const nl = text.indexOf("\n", i);
    if (nl === -1) {
      out.push(text.slice(i));
      break;
    }
    out.push(text.slice(i, nl + 1));
    i = nl + 1;
  }
  return out;
}

const bare = (line: string) => line.replace(/\r?\n$/, "");
const cells = (line: string) => bare(line).trim().replace(/^\|/, "").replace(/\|$/, "").split("|").map((c) => c.trim());

function isTableStart(lines: string[], i: number): boolean {
  if (i + 1 >= lines.length) return false;
  if (!bare(lines[i]).includes("|")) return false;
  return TABLE_SEP.test(bare(lines[i + 1]));
}

function isBlockStart(lines: string[], i: number): boolean {
  const line = bare(lines[i]);
  return (
    HEADING.test(line) ||
    FENCE.test(line) ||
    RULE.test(line) ||
    LIST_ITEM.test(line) ||
    /^[ \t]*>/.test(line) ||
    IMAGE.test(line) ||
    isTableStart(lines, i)
  );
}

function alignOf(sep: string): (string | null)[] {
  return cells(sep).map((c) => {
    const left = c.startsWith(":");
    const right = c.endsWith(":");
    if (left && right) return "center";
    if (right) return "right";
    if (left) return "left";
    return null;
  });
}

function parseList(lines: string[], start: number, lead: string, id: string): { block: Block; next: number } {
  const items: ListItem[] = [];
  let i = start;
  let ordered = false;
  while (i < lines.length) {
    const m = LIST_ITEM.exec(bare(lines[i]));
    if (!m) break;
    if (/^\d/.test(m[2])) ordered = true;
    const task = TASK.exec(m[3]);
    items.push({ indent: m[1], marker: m[2], text: task ? task[2] : m[3], ...(task ? { checked: task[1].toLowerCase() === "x" } : {}) });
    i++;
  }
  const raw = lead + lines.slice(start, i).join("");
  return { block: { id, type: "list", raw, lead, ordered, items }, next: i };
}

export function parseMarkdown(text: string): Document {
  try {
    return parseUnsafe(text);
  } catch {
    // A parser bug must never cost the person their text: keep the whole input as one raw block.
    return { schemaVersion: DOCUMENT_SCHEMA_VERSION, blocks: [{ id: "blk-1", type: "raw", raw: text, lead: "", reason: "parser failure" }], source: text, tail: "" };
  }
}

function parseUnsafe(text: string): Document {
  const lines = splitLines(text);
  const blocks: Block[] = [];
  let i = 0;
  let lead = "";
  let n = 0;
  const nextId = () => `blk-${++n}`;

  while (i < lines.length) {
    if (BLANK.test(bare(lines[i]))) {
      lead += lines[i];
      i++;
      continue;
    }
    const line = bare(lines[i]);
    const id = nextId();

    const fence = FENCE.exec(line);
    if (fence) {
      const mark = fence[1];
      const lang = fence[2].trim();
      let j = i + 1;
      const body: string[] = [];
      while (j < lines.length) {
        const close = bare(lines[j]).trim();
        if (close.startsWith(mark[0].repeat(mark.length)) && close.replace(/[`~]/g, "") === "") break;
        body.push(lines[j]);
        j++;
      }
      const end = j < lines.length ? j + 1 : j;
      blocks.push({ id, type: "code", raw: lead + lines.slice(i, end).join(""), lead, fence: mark, lang, code: body.join("") });
      lead = "";
      i = end;
      continue;
    }

    const heading = HEADING.exec(line);
    if (heading) {
      blocks.push({ id, type: "heading", raw: lead + lines[i], lead, level: heading[1].length, text: heading[2] });
      lead = "";
      i++;
      continue;
    }

    if (RULE.test(line)) {
      blocks.push({ id, type: "rule", raw: lead + lines[i], lead });
      lead = "";
      i++;
      continue;
    }

    if (isTableStart(lines, i)) {
      const header = cells(lines[i]);
      const align = alignOf(bare(lines[i + 1]));
      let j = i + 2;
      const rows: string[][] = [];
      while (j < lines.length && bare(lines[j]).includes("|") && !BLANK.test(bare(lines[j]))) {
        rows.push(cells(lines[j]));
        j++;
      }
      blocks.push({ id, type: "table", raw: lead + lines.slice(i, j).join(""), lead, header, align, rows });
      lead = "";
      i = j;
      continue;
    }

    if (LIST_ITEM.test(line)) {
      const { block, next } = parseList(lines, i, lead, id);
      blocks.push(block);
      lead = "";
      i = next;
      continue;
    }

    if (/^[ \t]*>/.test(line)) {
      const parts: string[] = [];
      let j = i;
      while (j < lines.length && /^[ \t]*>/.test(bare(lines[j]))) {
        parts.push(bare(lines[j]).replace(/^[ \t]*>[ \t]?/, ""));
        j++;
      }
      blocks.push({ id, type: "blockquote", raw: lead + lines.slice(i, j).join(""), lead, text: parts.join("\n") });
      lead = "";
      i = j;
      continue;
    }

    const image = IMAGE.exec(line);
    if (image) {
      blocks.push({ id, type: "image", raw: lead + lines[i], lead, alt: image[1], src: image[2] });
      lead = "";
      i++;
      continue;
    }

    // Paragraph: consecutive lines until a blank line or the start of another block.
    let j = i + 1;
    while (j < lines.length && !BLANK.test(bare(lines[j])) && !isBlockStart(lines, j)) j++;
    const textLines = lines.slice(i, j).map(bare);
    const looksLikeHtml = /^[ \t]*<[a-zA-Z!/]/.test(line);
    blocks.push({
      id,
      type: looksLikeHtml ? "raw" : "paragraph",
      raw: lead + lines.slice(i, j).join(""),
      lead,
      ...(looksLikeHtml ? { reason: "html block" } : { text: textLines.join("\n") }),
    } as Block);
    lead = "";
    i = j;
  }

  return { schemaVersion: DOCUMENT_SCHEMA_VERSION, blocks, source: text, tail: lead };
}
