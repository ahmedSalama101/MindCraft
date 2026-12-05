import { DOCUMENT_SCHEMA_VERSION, type Block, type Document, type ListItem, type QuoteLine } from "./types";

/** Parses Markdown into a Document. It never throws and never discards text: anything it does not
 *  understand becomes a raw block holding the original characters, and an internal failure returns
 *  the whole input as one raw block. Callers can always serialize what they passed in. */

const BLANK = /^[ \t]*$/;
const HEADING = /^(#{1,6})([ \t]+)(.*)$/;
const FENCE = /^([ \t]*)(`{3,}|~{3,})(.*)$/;
const RULE = /^[ \t]*([-*_])(?:[ \t]*\1){2,}[ \t]*$/;
const LIST_ITEM = /^([ \t]*)([-*+]|\d{1,9}[.)])([ \t]+)(.*)$/;
const TASK = /^\[([ xX])\]([ \t]+)(.*)$/;
const TABLE_SEP = /^[ \t]*\|?[ \t]*:?-+:?[ \t]*(\|[ \t]*:?-+:?[ \t]*)*\|?[ \t]*$/;
const IMAGE = /^[ \t]*!\[([^\]]*)\]\(([^)\s]+)(?:[ \t]+"([^"]*)")?\)[ \t]*$/;
const SETEXT = /^[ \t]*(=+|-+)[ \t]*$/;
const QUOTE = /^([ \t]*>)([ \t]?)(.*)$/;
const FRONT_MATTER_END = /^[ \t]*(-{3}|\.{3})[ \t]*$/;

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

/** Splits a table row on unescaped pipes. `a \| b` stays one cell; the escape is kept in the cell. */
function splitCells(line: string): string[] {
  const out: string[] = [];
  let cur = "";
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (ch === "\\" && i + 1 < line.length) {
      cur += ch + line[i + 1];
      i++;
      continue;
    }
    if (ch === "|") {
      out.push(cur);
      cur = "";
      continue;
    }
    cur += ch;
  }
  out.push(cur);
  return out;
}

function rowCells(line: string, outerPipes: boolean): string[] {
  const trimmed = bare(line).trim();
  const parts = splitCells(trimmed);
  if (outerPipes) {
    // the first and last parts are the text before the leading pipe and after the trailing one
    parts.shift();
    parts.pop();
  }
  return parts.map((c) => c.trim());
}

function hasOuterPipes(line: string): boolean {
  const t = bare(line).trim();
  return t.length > 1 && t.startsWith("|") && t.endsWith("|") && !t.endsWith("\\|");
}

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
    QUOTE.test(line) ||
    IMAGE.test(line) ||
    isTableStart(lines, i) ||
    isSetextUnderline(lines, i)
  );
}

function isSetextUnderline(lines: string[], i: number): boolean {
  if (i === 0 || i + 1 > lines.length) return false;
  const next = lines[i];
  const prev = lines[i - 1];
  if (!next || !prev) return false;
  if (!SETEXT.test(bare(next))) return false;
  if (BLANK.test(bare(prev))) return false;
  return !isBlockStartLine(bare(prev));
}

function isBlockStartLine(line: string): boolean {
  return HEADING.test(line) || FENCE.test(line) || RULE.test(line) || LIST_ITEM.test(line) || QUOTE.test(line) || IMAGE.test(line);
}

function alignOf(sep: string): (string | null)[] {
  return rowCells(sep, hasOuterPipes(sep)).map((c) => {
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
    const task = TASK.exec(m[4]);
    items.push({
      indent: m[1],
      marker: m[2],
      gap: m[3],
      text: task ? task[3] : m[4],
      ...(task ? { checked: task[1].toLowerCase() === "x", taskGap: task[2] } : {}),
    });
    i++;
  }
  const raw = lead + lines.slice(start, i).join("");
  return { block: { id, type: "list", raw, lead, ordered, items }, next: i };
}

/** FNV-1a over the block's own source, base 36. Ids are derived from content, so the same text always
 *  produces the same ids and a different text cannot silently inherit them. */
function contentId(raw: string): string {
  let h = 0x811c9dc5;
  for (let i = 0; i < raw.length; i++) {
    h ^= raw.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return `b${h.toString(36)}`;
}

export type ParseImpl = (text: string) => Document;

export function parseMarkdown(text: string, impl: ParseImpl = parseUnsafe): Document {
  try {
    return impl(text);
  } catch {
    // A parser bug must never cost the person their text: keep the whole input as one raw block.
    return {
      schemaVersion: DOCUMENT_SCHEMA_VERSION,
      blocks: [{ id: contentId(text), type: "raw", raw: text, lead: "", reason: "parser failure" }],
      source: text,
      tail: "",
    };
  }
}

function parseUnsafe(text: string): Document {
  const lines = splitLines(text);
  const blocks: Block[] = [];
  const used = new Set<string>();
  const nextId = (raw: string, lead = "") => {
    // the hash covers the block body, not the blank lines in front of it, so inserting a block
    // above another does not change the id of the one below
    const base = contentId(raw.slice(lead.length));
    let id = base;
    let n = 1;
    while (used.has(id)) id = `${base}-${++n}`;
    used.add(id);
    return id;
  };
  let i = 0;
  let lead = "";

  // YAML front matter, only at the very start of the note.
  if (lines.length > 1 && bare(lines[0]).trim() === "---") {
    let j = 1;
    while (j < lines.length && !FRONT_MATTER_END.test(bare(lines[j]))) j++;
    if (j < lines.length) {
      const end = j + 1;
      const raw = lines.slice(0, end).join("");
      blocks.push({ id: nextId(raw, lead), type: "frontmatter", raw, lead: "", text: lines.slice(1, j).join("") });
      i = end;
    }
  }

  while (i < lines.length) {
    if (BLANK.test(bare(lines[i]))) {
      lead += lines[i];
      i++;
      continue;
    }
    const line = bare(lines[i]);

    const fence = FENCE.exec(line);
    if (fence) {
      const [, indent, mark] = fence;
      const info = fence[3];
      let j = i + 1;
      const body: string[] = [];
      let close = "";
      while (j < lines.length) {
        const candidate = bare(lines[j]).trim();
        const isClose = candidate.length >= mark.length && candidate[0] === mark[0] && candidate.replace(/[`~]/g, "") === "";
        if (isClose) {
          close = bare(lines[j]);
          break;
        }
        body.push(lines[j]);
        j++;
      }
      const end = close ? j + 1 : j;
      const raw = lead + lines.slice(i, end).join("");
      blocks.push({
        id: nextId(raw, lead),
        type: "code",
        raw,
        lead,
        fence: mark,
        info,
        lang: info.trim(),
        code: body.join(""),
        close,
        indent,
      });
      lead = "";
      i = end;
      continue;
    }

    const heading = HEADING.exec(line);
    if (heading) {
      const rest = heading[3];
      const closingMatch = /^(.*?)([ \t]+#+[ \t]*)$/.exec(rest);
      const text = closingMatch ? closingMatch[1] : rest;
      const closing = closingMatch ? closingMatch[2] : "";
      const raw = lead + lines[i];
      blocks.push({
        id: nextId(raw, lead),
        type: "heading",
        raw,
        lead,
        level: heading[1].length,
        text,
        style: "atx",
        gap: heading[2],
        closing,
        underline: "",
      });
      lead = "";
      i++;
      continue;
    }

    if (i + 1 < lines.length && SETEXT.test(bare(lines[i + 1])) && !isBlockStartLine(line) && !BLANK.test(line)) {
      const underline = bare(lines[i + 1]);
      const raw = lead + lines.slice(i, i + 2).join("");
      blocks.push({
        id: nextId(raw, lead),
        type: "heading",
        raw,
        lead,
        level: underline.trim().startsWith("=") ? 1 : 2,
        text: line,
        style: "setext",
        gap: "",
        closing: "",
        underline,
      });
      lead = "";
      i += 2;
      continue;
    }

    if (RULE.test(line)) {
      const raw = lead + lines[i];
      blocks.push({ id: nextId(raw, lead), type: "rule", raw, lead });
      lead = "";
      i++;
      continue;
    }

    if (isTableStart(lines, i)) {
      const outerPipes = hasOuterPipes(lines[i]);
      const header = rowCells(lines[i], outerPipes);
      const separator = bare(lines[i + 1]);
      const align = alignOf(separator);
      let j = i + 2;
      const rows: string[][] = [];
      while (j < lines.length && bare(lines[j]).includes("|") && !BLANK.test(bare(lines[j]))) {
        rows.push(rowCells(lines[j], outerPipes));
        j++;
      }
      const raw = lead + lines.slice(i, j).join("");
      blocks.push({ id: nextId(raw, lead), type: "table", raw, lead, header, align, rows, outerPipes, separator });
      lead = "";
      i = j;
      continue;
    }

    if (LIST_ITEM.test(line)) {
      const { block, next } = parseList(lines, i, lead, "");
      const withId = { ...block, id: nextId(block.raw, lead) } as Block;
      blocks.push(withId);
      lead = "";
      i = next;
      continue;
    }

    if (QUOTE.test(line)) {
      const quoteLines: QuoteLine[] = [];
      let j = i;
      while (j < lines.length && QUOTE.test(bare(lines[j]))) {
        const m = QUOTE.exec(bare(lines[j]))!;
        quoteLines.push({ prefix: m[1] + m[2], text: m[3] });
        j++;
      }
      const raw = lead + lines.slice(i, j).join("");
      blocks.push({ id: nextId(raw, lead), type: "blockquote", raw, lead, text: quoteLines.map((l) => l.text).join("\n"), lines: quoteLines });
      lead = "";
      i = j;
      continue;
    }

    const image = IMAGE.exec(line);
    if (image) {
      const raw = lead + lines[i];
      blocks.push({
        id: nextId(raw, lead),
        type: "image",
        raw,
        lead,
        alt: image[1],
        src: image[2],
        ...(image[3] !== undefined ? { title: image[3] } : {}),
      });
      lead = "";
      i++;
      continue;
    }

    // Paragraph: consecutive lines until a blank line or the start of another block.
    let j = i + 1;
    while (j < lines.length && !BLANK.test(bare(lines[j])) && !isBlockStart(lines, j)) j++;
    const raw = lead + lines.slice(i, j).join("");
    const body = raw.slice(lead.length);
    const looksLikeHtml = /^[ \t]*<[a-zA-Z!/]/.test(line);
    blocks.push(
      looksLikeHtml
        ? { id: nextId(raw, lead), type: "raw", raw, lead, reason: "html block" }
        : { id: nextId(raw, lead), type: "paragraph", raw, lead, text: body.replace(/\r?\n$/, "") },
    );
    lead = "";
    i = j;
  }

  return { schemaVersion: DOCUMENT_SCHEMA_VERSION, blocks, source: text, tail: lead };
}
