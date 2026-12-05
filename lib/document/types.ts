/** The canonical document model.
 *
 *  A note is a Document: an ordered list of blocks with stable ids, each carrying both its structure
 *  and its exact Markdown source. Markdown is a projection of the document, not the document itself;
 *  see docs/adr/0008-canonical-document-model.md for the decision and the conversion rules.
 *
 *  Every block keeps `raw`, the exact text it came from, because a conversion that cannot reproduce
 *  what the person wrote is a conversion that loses data. Structure sits beside it and is proven
 *  against `raw` by renderBlock(), so the structure is real and not a wrapper around a string.
 */
export const DOCUMENT_SCHEMA_VERSION = 1;

export type BlockId = string;

type Base = { id: BlockId; /** exact source, including any leading blank lines */ raw: string; /** blank lines that preceded this block */ lead: string };

export type HeadingBlock = Base & { type: "heading"; level: number; text: string };
export type ParagraphBlock = Base & { type: "paragraph"; text: string };
export type ListItem = { indent: string; marker: string; text: string; checked?: boolean };
export type ListBlock = Base & { type: "list"; ordered: boolean; items: ListItem[] };
export type CodeBlock = Base & { type: "code"; fence: string; lang: string; code: string };
export type TableBlock = Base & { type: "table"; header: string[]; align: (string | null)[]; rows: string[][] };
export type QuoteBlock = Base & { type: "blockquote"; text: string };
export type ImageBlock = Base & { type: "image"; alt: string; src: string };
export type RuleBlock = Base & { type: "rule" };
/** Syntax the model does not understand. It is kept verbatim and never dropped. */
export type RawBlock = Base & { type: "raw"; reason: string };

export type Block = HeadingBlock | ParagraphBlock | ListBlock | CodeBlock | TableBlock | QuoteBlock | ImageBlock | RuleBlock | RawBlock;

export type Document = {
  schemaVersion: number;
  blocks: Block[];
  /** the exact text this document was parsed from; serialize falls back to it if a block cannot render */
  source: string;
  /** whitespace after the last block, preserved so a round trip is byte exact */
  tail: string;
};
