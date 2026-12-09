"use client";
/** The note body as one CodeMirror 6 surface.
 *
 *  The document is the stored markdown, character for character: no parse on the way in, no serialise on the
 *  way out. Every change is handed up whole, so the note is saved by the same path the block editor uses.
 *
 *  A change that comes from outside the editor - the app's own undo, a find-and-replace, an AI edit - is
 *  applied as a replacement that is deliberately kept out of CodeMirror's history: the app's history is what
 *  undoes those, and two histories over the same text would take turns undoing each other's work.
 */
import { useEffect, useRef } from "react";
import { EditorState, Transaction } from "@codemirror/state";
import { EditorView } from "@codemirror/view";
import { editorExtensions } from "@/lib/editor/codemirror-setup";
import "./codemirror.css";

export type Props = {
  /** The stored body. Read when the surface mounts; later changes from outside arrive as `value`. */
  value: string;
  onChange: (content: string) => void;
  /** The caret, in the note's own offsets, whenever it moves. The app's own commands (a heading, a wrap in
   *  bold, an insert) work from a caret, so they need the surface's, not a textarea's. */
  onSelection?: (range: { start: number; end: number }) => void;
  ariaLabel?: string;
  className?: string;
};

export default function CodeMirrorSurface({ value, onChange, onSelection, ariaLabel = "Note body", className }: Props) {
  const host = useRef<HTMLDivElement | null>(null);
  const view = useRef<EditorView | null>(null);
  const change = useRef(onChange);
  const selection = useRef(onSelection);
  const first = useRef(value);

  useEffect(() => {
    change.current = onChange;
    selection.current = onSelection;
  }, [onChange, onSelection]);

  useEffect(() => {
    const parent = host.current;
    if (!parent) return;
    const instance = new EditorView({
      parent,
      state: EditorState.create({
        doc: first.current,
        extensions: editorExtensions({
          onChange: (doc) => change.current(doc),
          onSelection: (range) => selection.current?.(range),
          ariaLabel,
        }),
      }),
    });
    view.current = instance;
    return () => {
      instance.destroy();
      view.current = null;
    };
  }, [ariaLabel]);

  useEffect(() => {
    const instance = view.current;
    if (!instance) return;
    if (instance.state.doc.toString() === value) return;
    // Only the part that actually differs is replaced, so the caret maps through the change instead of being
    // thrown to the top of the note: an AI edit three paragraphs down leaves the person's caret where it was.
    const before = instance.state.doc.toString();
    let head = 0;
    while (head < before.length && head < value.length && before[head] === value[head]) head++;
    let tail = 0;
    while (
      tail < before.length - head &&
      tail < value.length - head &&
      before[before.length - 1 - tail] === value[value.length - 1 - tail]
    ) tail++;
    instance.dispatch({
      changes: { from: head, to: before.length - tail, insert: value.slice(head, value.length - tail) },
      annotations: Transaction.addToHistory.of(false),
    });
  }, [value]);

  return <div className={className ? `cm-surface ${className}` : "cm-surface"} ref={host} />;
}
