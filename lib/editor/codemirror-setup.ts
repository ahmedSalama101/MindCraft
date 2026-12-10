/** The extension set the note's CodeMirror surface runs.
 *
 *  One list, in one place, because two things have to agree about it: the component that mounts the view,
 *  and the test that reads the stylesheet CodeMirror injects so the Content-Security-Policy can allow it by
 *  hash (lib/editor/codemirror-styles.test.ts). A second copy of this list would drift, and the failure it
 *  would cause is invisible in code and visible only on screen: an unstyled editor.
 *
 *  Imports are relative on purpose. Nothing here touches React or the DOM at module scope, so the set can be
 *  mounted in jsdom by a test as well as in a browser.
 */
import { EditorState, type Extension } from "@codemirror/state";
import { EditorView, drawSelection, highlightActiveLine, keymap, placeholder } from "@codemirror/view";
import { defaultKeymap, history, historyKeymap, indentWithTab } from "@codemirror/commands";
import { markdown } from "@codemirror/lang-markdown";
import { defaultHighlightStyle, syntaxHighlighting } from "@codemirror/language";
import { livePreview } from "./live-preview";
import { perLineDirection } from "./line-direction";
import { wrapMark } from "./format";

export type Setup = {
  /** Called with the whole document on every change, ready to store as it is. */
  onChange?: (doc: string) => void;
  /** Called with the caret's range whenever it moves, in the note's own offsets. */
  onSelection?: (range: { start: number; end: number }) => void;
  /** A note that is only being read: the view draws it and takes no keystrokes. */
  readOnly?: boolean;
  ariaLabel?: string;
};

/** Mod-b and Mod-i, the two marks people already press for. One transaction each, so one undo takes the
 *  mark off again, and the caret stays on the words it was on. */
function wrapIn(view: EditorView, mark: string): boolean {
  const { from, to } = view.state.selection.main;
  const next = wrapMark(view.state.doc.toString(), from, to, mark);
  view.dispatch({
    changes: { from: next.from, to: next.to, insert: next.text.slice(next.from, next.to) },
    selection: { anchor: next.start, head: next.end },
    userEvent: "input.format",
    scrollIntoView: true,
  });
  return true;
}

const formatKeymap = keymap.of([
  { key: "Mod-b", run: (view) => wrapIn(view, "**") },
  { key: "Mod-i", run: (view) => wrapIn(view, "*") },
]);

/** What an empty note says, word for word the old surface's hint. */
export const EMPTY_NOTE_HINT = "Start writing… link notes with [[double brackets]]";

export function editorExtensions({ onChange, onSelection, readOnly = false, ariaLabel = "Note body" }: Setup = {}): Extension[] {
  const extensions: Extension[] = [
    history(),
    drawSelection(),
    highlightActiveLine(),
    EditorView.lineWrapping,
    markdown(),
    syntaxHighlighting(defaultHighlightStyle, { fallback: true }),
    formatKeymap,
    keymap.of([...defaultKeymap, ...historyKeymap, indentWithTab]),
    // `dir="auto"` on the content is the base direction; the direction of each line is set on the line itself
    // (lib/editor/line-direction.ts) and CodeMirror is told to read it per line, so the caret, the selection and
    // Home/End follow the line as it is drawn rather than the content's single direction. `unicode-bidi:
    // plaintext` per line in components/codemirror.css draws the same answer.
    EditorView.contentAttributes.of({ dir: "auto", spellcheck: "false", "aria-label": ariaLabel }),
    perLineDirection,
    livePreview,
  ];
  // The old block editor told an empty note what to do with itself ("Start writing… link notes with
  // [[double brackets]]"), and the swap dropped that: an empty surface with a caret in it says nothing about
  // where a link or a heading comes from. The same sentence, in the surface's own placeholder, and only where
  // someone can write: a note being read is not asked to start writing.
  if (!readOnly) extensions.push(placeholder(EMPTY_NOTE_HINT));
  if (readOnly) extensions.push(EditorState.readOnly.of(true), EditorView.editable.of(false));
  if (onChange || onSelection) {
    extensions.push(
      EditorView.updateListener.of((update) => {
        if (update.docChanged && onChange) onChange(update.state.doc.toString());
        if (update.selectionSet && onSelection) {
          const { from, to } = update.state.selection.main;
          onSelection({ start: from, end: to });
        }
      }),
    );
  }
  return extensions;
}
