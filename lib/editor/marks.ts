/** Which marks are on at the caret, for the toolbar's own state.
 *
 *  A toolbar button that cannot say whether bold is already on is a button that makes a person guess. The
 *  answer is the same question the decorations answer, so it is asked of the same rules: the note is run
 *  through `preview` and the caret's position is looked up in what came back. That way the button and the
 *  text can never disagree about what `**` means.
 */
import { preview, shapeOfLine } from "./marker-ranges";

export type Marks = {
  bold: boolean;
  italic: boolean;
  strike: boolean;
  code: boolean;
  link: boolean;
  /** 0 for a line that is not a heading, otherwise 1 to 6. */
  heading: number;
  quote: boolean;
  bullet: boolean;
  ordered: boolean;
  task: boolean;
};

const NONE: Marks = {
  bold: false, italic: false, strike: false, code: false, link: false,
  heading: 0, quote: false, bullet: false, ordered: false, task: false,
};

export function marksAt(text: string, from: number, to: number = from): Marks {
  const at = Math.max(0, Math.min(from, text.length));
  const previewed = preview(text);
  const lineStart = text.lastIndexOf("\n", Math.max(0, at - 1)) + 1;
  const lineText = text.slice(lineStart, text.indexOf("\n", lineStart) === -1 ? text.length : text.indexOf("\n", lineStart));
  const line = previewed.headings.find((h) => h.line === lineOf(text, lineStart));
  const inside = (kind: "bold" | "italic" | "strike" | "code" | "link" | "wikilink") =>
    previewed.style.some((span) => span.kind === kind && at >= span.from && at <= Math.max(span.from, to));
  const shape = shapeOfLine(lineText);
  const heading = line ? line.level : 0;
  return {
    ...NONE,
    bold: inside("bold"),
    italic: inside("italic"),
    strike: inside("strike"),
    code: inside("code"),
    link: inside("link") || inside("wikilink"),
    heading,
    quote: shape?.kind === "quote",
    bullet: shape?.kind === "bullet",
    ordered: shape?.kind === "ordered",
    task: shape?.kind === "task" || shape?.kind === "taskDone",
  };
}

/** The 0-based line a document offset sits on. */
function lineOf(text: string, offset: number): number {
  let line = 0;
  for (let i = 0; i < offset; i += 1) if (text[i] === "\n") line += 1;
  return line;
}
