/** Each line of a note takes its own direction, and CodeMirror is told which one it is.
 *
 *  CSS alone draws a mixed note correctly (`unicode-bidi: plaintext` on the line), but it does not tell the
 *  editor anything: the browser lays the line out, while CodeMirror keeps its own idea of where the caret may
 *  go. Without a direction per line, CodeMirror reads the whole content as one direction and walks the caret
 *  through an Arabic line in the order that direction implies, so ArrowLeft jumps between the English word and
 *  the Arabic run instead of stepping through the line the way it is drawn.
 *
 *  `EditorView.perLineTextDirection` is what makes CodeMirror ask each line for its direction. It asks the DOM
 *  (`getComputedStyle(line).direction`), and a line only has a direction of its own if something sets it, so
 *  this extension stamps every visible line with `dir="rtl"` or `dir="ltr"`. The rule is the same one CSS uses
 *  for `plaintext` - the first strong character decides - so the drawn line and the editor's model agree.
 */
import type { Extension } from "@codemirror/state";
import { Decoration, EditorView, ViewPlugin, type DecorationSet, type ViewUpdate } from "@codemirror/view";

/** A character that carries direction: letters only. Digits, punctuation, spaces and symbols are neutral, and
 *  a line that holds nothing but those follows the base direction rather than inventing one. Arabic-Indic
 *  digits (٠-٩) are numbers, not letters, so they do not make a line right-to-left on their own. */
const STRONG = /\p{L}/u;

/** The letters of the scripts written right to left, as code point ranges: Hebrew, Arabic (including its
 *  supplement, extended-A and the presentation forms), Syriac, Thaana and NKo. Written as ranges rather than
 *  `\p{Script=…}` because the TypeScript lib this project compiles against rejects script property escapes.
 *  Every range holds letters and also marks, digits and punctuation; the letter test above runs first, so only
 *  letters ever reach this one. */
const RIGHT_TO_LEFT = /[\u0591-\u05F4\u0600-\u06FF\u0700-\u074F\u0750-\u077F\u0780-\u07BF\u07C0-\u07FF\u08A0-\u08FF\uFB1D-\uFB4F\uFB50-\uFDFF\uFE70-\uFEFF]/;

/** The direction a line is read in: its first strong character decides, and a line with none reads left to
 *  right, which is the app's base direction. */
export function lineDirection(text: string): "rtl" | "ltr" {
  for (const character of text) {
    if (!STRONG.test(character)) continue;
    return RIGHT_TO_LEFT.test(character) ? "rtl" : "ltr";
  }
  return "ltr";
}

function directionsIn(view: EditorView): DecorationSet {
  const ranges: ReturnType<Decoration["range"]>[] = [];
  for (const { from, to } of view.visibleRanges) {
    let pos = from;
    while (pos <= to) {
      const line = view.state.doc.lineAt(pos);
      ranges.push(Decoration.line({ attributes: { dir: lineDirection(line.text) } }).range(line.from));
      pos = line.to + 1;
    }
  }
  return Decoration.set(ranges);
}

/** Stamps every visible line with its own direction, and rebuilds when the text or the viewport moves. Only
 *  the lines in view are stamped: a note of ten thousand lines does not pay for them on every keystroke, and a
 *  line scrolled into view is stamped before it is drawn. */
export const lineDirections = ViewPlugin.fromClass(
  class {
    decorations: DecorationSet;
    constructor(view: EditorView) {
      this.decorations = directionsIn(view);
    }
    update(update: ViewUpdate) {
      if (update.docChanged || update.viewportChanged) this.decorations = directionsIn(update.view);
    }
  },
  { decorations: (plugin) => plugin.decorations },
);

/** What this does not fix, measured rather than guessed.
 *
 *  At a line break between two directions the caret can bounce between the two positions that share a column.
 *  On this build, from the end of an Arabic line (line 2, offset 39) ArrowLeft goes to the start of the line
 *  below (3:0), and ArrowLeft there comes back to 2:39. Before this extension, the same presses from 2:39 gave
 *  3:0 and then 3:3, 3:2, 3:1, 3:4, 3:5, 3:31 - the boundary was broken either way, only differently.
 *
 *  The cause is that CodeMirror keeps the caret's column across a line break, and at that boundary the two
 *  positions are in the same column. Three fixes were tried and measured: swapping the arrow keys on a
 *  right-to-left line (worse: it reversed the within-line walk this file exists to fix), and two versions of a
 *  keymap that crosses the break logically (both bounced, because at the boundary "forward on a right-to-left
 *  line" and "backward on a left-to-right line" name the same position). Doing it properly needs a
 *  direction-of-travel rule - once the caret has crossed into a right-to-left line while moving backwards, keep
 *  moving logically backwards - which is a change of behaviour that should be decided, not guessed.
 */

/** What the editor's extension set adds for direction: the per-line attribute above, and the facet that makes
 *  CodeMirror read it. */
export const perLineDirection: Extension = [EditorView.perLineTextDirection.of(true), lineDirections];
