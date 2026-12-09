/** The decoration layer: marker-ranges turned into CodeMirror decorations.
 *
 *  Kept apart from the rules in `marker-ranges.ts` so the rules can be tested as plain data and this file can
 *  be tested for the one thing that only exists here: that the decorations build, in order, without
 *  overlapping. `decorationsFor` takes a `Text` and the active lines, so a test can drive it without a view.
 */
import { type Text } from "@codemirror/state";
import { Decoration, type DecorationSet, EditorView, ViewPlugin, type ViewUpdate } from "@codemirror/view";
import { preview, type MarkerKind } from "./marker-ranges";

const marks: Partial<Record<Exclude<MarkerKind, "heading">, Decoration>> = {
  bold: Decoration.mark({ class: "cm-proto-bold" }),
  italic: Decoration.mark({ class: "cm-proto-italic" }),
  code: Decoration.mark({ class: "cm-proto-code" }),
  link: Decoration.mark({ class: "cm-proto-link" }),
  wikilink: Decoration.mark({ class: "cm-proto-wikilink" }),
  strike: Decoration.mark({ class: "cm-proto-strike" }),
  ordered: Decoration.mark({ class: "cm-proto-ordered" }),
};

/** The line-level classes: the shape of a row, drawn by the stylesheet where its marker used to be. */
const lineMarks = {
  quote: Decoration.line({ class: "cm-proto-quote" }),
  bullet: Decoration.line({ class: "cm-proto-bullet" }),
  ordered: Decoration.line({ class: "cm-proto-ordered-line" }),
  task: Decoration.line({ class: "cm-proto-task" }),
  taskDone: Decoration.line({ class: "cm-proto-task-done" }),
} as const;

/** The lines the caret or selection touches, 0-based, as `preview` wants them. */
export function activeLines(doc: Text, ranges: readonly { from: number; to: number }[]): Set<number> {
  const lines = new Set<number>();
  for (const range of ranges) {
    const first = doc.lineAt(range.from).number;
    const last = doc.lineAt(range.to).number;
    for (let n = first; n <= last; n += 1) lines.add(n - 1);
  }
  return lines;
}

export function decorationsFor(doc: Text, active: ReadonlySet<number>): DecorationSet {
  const { hide, style, headings, lines } = preview(doc.toString(), active);
  const ranges = [];
  for (const heading of headings) {
    ranges.push(Decoration.line({ class: `cm-proto-heading cm-proto-h${heading.level}` }).range(doc.line(heading.line + 1).from));
  }
  for (const line of lines) {
    ranges.push(lineMarks[line.kind].range(doc.line(line.line + 1).from));
  }
  for (const marker of hide) {
    if (marker.to > marker.from) ranges.push(Decoration.replace({}).range(marker.from, marker.to));
  }
  for (const span of style) {
    const mark = marks[span.kind];
    if (mark && span.to > span.from) ranges.push(mark.range(span.from, span.to));
  }
  return Decoration.set(ranges, true);
}

const plugin = ViewPlugin.fromClass(
  class {
    decorations: DecorationSet;
    constructor(view: EditorView) {
      this.decorations = decorationsFor(view.state.doc, activeLines(view.state.doc, view.state.selection.ranges));
    }
    update(update: ViewUpdate) {
      if (!update.docChanged && !update.selectionSet && !update.viewportChanged) return;
      this.decorations = decorationsFor(update.state.doc, activeLines(update.state.doc, update.state.selection.ranges));
    }
  },
  { decorations: (value) => value.decorations },
);

/** The extension a view mounts. */
export const livePreview = plugin;
