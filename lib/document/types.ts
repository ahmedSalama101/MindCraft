/** The canonical document model.
 *
 *  A note is a Document: an ordered list of blocks with stable ids, each carrying both its structure
 *  and its exact Markdown source. Markdown is a projection of the document, not the document itself;
 *  see docs/adr/0008-canonical-document-model.md for the decision and the conversion rules.
 *
 *  Every block keeps `raw`, the exact text it came from, because a conversion that cannot reproduce
 *  what the person wrote is a conversion that loses data. The structured fields sit beside it and are
 *  proven against `raw` by `structureLosses()`, so the structure is real and not a wrapper around a
 *  string.
 */
export const DOCUMENT_SCHEMA_VERSION = 2;

export type BlockId = string;

type Base = {
  id: BlockId;
  /** exact source, including any leading blank lines */
  raw: string;
  /** blank lines that preceded this block */
  lead: string;
  /** set when a person changed the structured fields; the block is then written from structure */
  edited?: boolean;
};

export type HeadingBlock = Base & {
  type: "heading";
  level: number;
  text: string;
  /** "atx" for `## x`, "setext" for a line underlined with `===` or `---` */
  style: "atx" | "setext";
  /** the exact spacing between the hashes and the text */
  gap: string;
  /** trailing closing hashes with their leading space, e.g. " ##"; "" when there were none */
  closing: string;
  /** the underline line for a setext heading, verbatim */
  underline: string;
};

export type ParagraphBlock = Base & { type: "paragraph"; text: string };

export type ListItem = {
  indent: string;
  marker: string;
  /** exact spacing between the marker and the item text */
  gap: string;
  text: string;
  checked?: boolean;
  /** exact spacing between a task checkbox and the text */
  taskGap?: string;
};

export type ListBlock = Base & { type: "list"; ordered: boolean; items: ListItem[] };

export type CodeBlock = Base & {
  type: "code";
  /** the exact fence characters, three or more backticks or tildes */
  fence: string;
  /** text after the fence, verbatim (may include spacing before the language) */
  info: string;
  lang: string;
  code: string;
  /** the closing fence line, verbatim, or "" when the fence was never closed */
  close: string;
  /** indentation in front of the opening fence */
  indent: string;
};

export type TableBlock = Base & {
  type: "table";
  header: string[];
  align: (string | null)[];
  rows: string[][];
  /** whether the source rows were written with a leading and trailing pipe */
  outerPipes: boolean;
  /** the alignment row, verbatim, so a non-canonical separator still round trips */
  separator: string;
};

export type QuoteLine = { prefix: string; text: string };
export type QuoteBlock = Base & { type: "blockquote"; text: string; lines: QuoteLine[] };

export type ImageBlock = Base & { type: "image"; alt: string; src: string; title?: string };

export type RuleBlock = Base & { type: "rule" };

/** YAML front matter at the very start of a note. Kept verbatim; the model does not read YAML. */
export type FrontMatterBlock = Base & { type: "frontmatter"; text: string };

/** Syntax the model does not understand. It is kept verbatim and never dropped. */
export type RawBlock = Base & { type: "raw"; reason: string };

export type Block =
  | HeadingBlock
  | ParagraphBlock
  | ListBlock
  | CodeBlock
  | TableBlock
  | QuoteBlock
  | ImageBlock
  | RuleBlock
  | FrontMatterBlock
  | RawBlock;

export type Document = {
  schemaVersion: number;
  blocks: Block[];
  /** the exact text this document was parsed from */
  source: string;
  /** whitespace after the last block, preserved so a round trip is byte exact */
  tail: string;
  /** the number the next minted block id will use. It only ever increases, so a retired id is never
   *  handed out again (ADR-0008, id continuity). */
  nextId: number;
};
