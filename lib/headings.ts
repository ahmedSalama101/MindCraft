import { maskNonProse } from "./links";

/** One heading in a note, with the offset of the line it starts on. */
export type Heading = { text: string; level: number; offset: number };

/** The headings a reader can see, in order, at every level markdown has: h1 to h6.
 *
 *  Read through the same non-prose mask the link scanner uses, because the bug this replaces was exactly
 *  that difference: a `# not a heading` line inside a fenced code block was listed in the outline and could
 *  be jumped to, while `[[links]]` in the same block were correctly ignored. The mask blanks fences, HTML
 *  comments and indented code, and keeps every character in place, so an offset found in the masked text is
 *  the offset in the note.
 */
export function headingsIn(content: string): Heading[] {
  const { masked } = maskNonProse(content);
  const maskedLines = masked.split("\n");
  const lines = content.split("\n");
  const out: Heading[] = [];
  let offset = 0;
  for (let i = 0; i < maskedLines.length; i++) {
    const m = /^(#{1,6})\s+(.*)$/.exec(maskedLines[i]);
    if (m) {
      // The text comes from the note, not from the mask: the mask is a copy for reading, not the source.
      // The closing run of hashes goes: `## Title ##` is a heading called "Title", and leaving the hashes
      // in made the outline read as if the note were shouting. A `#` that is part of the words stays -
      // `# C#` keeps its sharp - so the run is only closed off when a space comes before it.
      const text = (lines[i] ?? "").replace(/^#{1,6}\s+/, "").replace(/(^|[ \t])#+[ \t]*$/, "").trim();
      if (text) out.push({ text, level: m[1].length, offset });
    }
    offset += (lines[i] ?? "").length + 1;
  }
  return out;
}
