/** The decoration layer: marker-ranges turned into CodeMirror decorations.
 *
 *  Kept apart from the rules in `marker-ranges.ts` so the rules can be tested as plain data and this file can
 *  be tested for the one thing that only exists here: that the decorations build, in order, without
 *  overlapping. `decorationsFor` takes a `Text` and the active lines, so a test can drive it without a view.
 */
import { type EditorState, type Text } from "@codemirror/state";
import { Decoration, type DecorationSet, EditorView, WidgetType } from "@codemirror/view";
import { preview, type MarkerKind } from "./marker-ranges";
import { StateField } from "@codemirror/state";
import { isColourKey } from "@/lib/note-colour";
import { parseFrontmatter } from "../frontmatter";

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

export function decorationsFor(doc: Text, active: ReadonlySet<number>, caretInProperties = false): DecorationSet {
  const text = doc.toString();
  const { hide, style, headings, lines } = preview(text, active);
  const ranges = [];
  // The note's properties are not body text: a `---` block at the top of the file is the note's fields, and
  // reading it as the first thing in the document made a note that has properties look like a note that starts
  // with punctuation. The block is folded into one quiet chip unless the caret is inside it, which is the same
  // rule the rest of this layer uses: the line you are on shows its own raw text so it stays editable.
  const front = parseFrontmatter(text);
  if (front && front.raw.length > 1) {
    // `caretInProperties` is the caret actually being inside the block, which the active lines cannot say: a
    // note opens with the caret at 0, and 0 is where the block starts, so every note would show its dashes
    // forever. A caret the person moved into the block reveals it, and the panel is the way to edit it.
    if (!caretInProperties) {
      // One block replacement, drawn as the chip: a fold that spans lines has to be a block decoration, and
      // CodeMirror refuses a line-break replacement from a plugin at all, so this whole layer is provided by a
      // state field (below) rather than a view plugin. A note with properties used to throw here, and the app's
      // error boundary took the page.
      // Counted the way the panel counts: the note's colour lives in the frontmatter too, and it is not a
      // property the person can see there, so it must not be counted here either. A note whose only line is
      // its colour folds to nothing rather than to a chip that says "1 property" about a line the panel hides.
      const shown = front.properties.filter((p) => !isColourKey(p.key)).length;
      ranges.push(
        Decoration.replace({ block: true, widget: propertiesChip(shown) }).range(0, front.raw.length - 1),
      );
    }
  }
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

/** The one-line stand-in for a note's frontmatter: how many fields it holds, in the place they sit. */
const propertiesChip = (count: number) =>
  new (class extends WidgetType {
    toDOM() {
      const chip = document.createElement("span");
      chip.setAttribute("aria-hidden", "true");
      if (count > 0) {
        chip.className = "cm-proto-properties";
        chip.textContent = count === 1 ? "1 property" : `${count} properties`;
      }
      return chip;
    }
  })();

/** The extension a view mounts.
 *
 *  A state field, not a view plugin: this layer folds a note's properties, and a fold that spans lines is a
 *  replacement of a line break, which CodeMirror allows only from a state field. A plugin threw "Decorations
 *  that replace line breaks may not be specified via plugins" on every note that had properties.
 */
export const livePreview = StateField.define<DecorationSet>({
  create: (state) => decorationsFor(state.doc, activeLines(state.doc, state.selection.ranges), caretInside(state)),
  update: (value, tr) =>
    tr.docChanged || tr.selection
      ? decorationsFor(tr.state.doc, activeLines(tr.state.doc, tr.state.selection.ranges), caretInside(tr.state))
      : value,
  provide: (field) => EditorView.decorations.from(field),
});

/** Whether the caret is inside the note's frontmatter block, which is the one place it is drawn as text. */
function caretInside(state: EditorState): boolean {
  const front = parseFrontmatter(state.doc.toString());
  if (!front) return false;
  const { from } = state.selection.main;
  return from > 0 && from < front.bodyStart;
}
