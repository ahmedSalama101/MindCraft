"use client";
/** The note body as one CodeMirror 6 surface.
 *
 *  The document is the stored markdown, character for character: no parse on the way in, no serialise on the
 *  way out. Every change is handed up whole, so the note is saved by the same path the block editor uses.
 *
 *  A change that comes from outside the editor - a find-and-replace, an AI apply, a version restore, an insert
 *  from the island - lands as one CodeMirror transaction labelled as a replace, so it is one undo step in this
 *  surface's history and one Ctrl+Z puts the note back as it was before the command. CodeMirror owns the
 *  history of the note body; the app's own stack keeps everything outside it (docs/adr/0028).
 */
import { forwardRef, useEffect, useImperativeHandle, useRef } from "react";
import { Compartment, EditorState } from "@codemirror/state";
import { EditorView } from "@codemirror/view";
import { redo, undo } from "@codemirror/commands";
import { editorExtensions } from "@/lib/editor/codemirror-setup";
import "./codemirror.css";

/** What the editor can ask the surface to do without owning its state. */
export type SurfaceHandle = {
  /** The surface's own undo, for the island's Undo control: the body's history is the surface's. */
  undo: () => void;
  redo: () => void;
  focus: () => void;
};

export type Props = {
  /** The stored body. Read when the surface mounts; later changes from outside arrive as `value`. */
  value: string;
  onChange: (content: string) => void;
  /** The caret, in the note's own offsets, whenever it moves. The app's own commands (a heading, a wrap in
   *  bold, an insert) work from a caret, so they need the surface's, not a textarea's. */
  onSelection?: (range: { start: number; end: number }) => void;
  /** A caret the app asks for: an insert that leaves the caret after itself, a find that reveals a match, an
   *  attach that lands at the offset it was picked from. `seq` makes two requests for the same place distinct. */
  caret?: { at: number; end: number; seq: number };
  /** Files pasted with (or without) text. The app inserts the text and attaches the files, as the block
   *  editor does, so a clipboard carrying both keeps both. */
  /** Keys the app's own menus want before the editor sees them: the `/` menu and the `[[` autocomplete
   *  own the arrows, Enter, Tab and Escape while they are open. Returning true means the key was used and
   *  CodeMirror must not act on it. */
  onKey?: (event: KeyboardEvent) => boolean;
  onPasteFiles?: (files: File[], text: string) => void;
  onDropFiles?: (files: File[]) => void;
  ariaLabel?: string;
  /** The menu the note body is driving, if one is open: focus stays in the text, so the text has to name the
   *  row the arrows are on and the list it belongs to, or a screen reader hears nothing about either. */
  menu?: { activeDescendant: string; controls: string } | null;
  className?: string;
};

const CodeMirrorSurface = forwardRef<SurfaceHandle, Props>(function CodeMirrorSurface(
  { value, onChange, onSelection, caret, onKey, onPasteFiles, onDropFiles, ariaLabel = "Note body", menu, className },
  ref,
) {
  const host = useRef<HTMLDivElement | null>(null);
  const view = useRef<EditorView | null>(null);
  const change = useRef(onChange);
  const selection = useRef(onSelection);
  const paste = useRef(onPasteFiles);
  const drop = useRef(onDropFiles);
  const keys = useRef(onKey);
  const first = useRef(value);
  const attrs = useRef(new Compartment());
  const ariaFor = (m: { activeDescendant: string; controls: string } | null | undefined) => ({
    dir: "auto",
    spellcheck: "false",
    "aria-label": ariaLabel,
    ...(m ? { "aria-activedescendant": m.activeDescendant, "aria-controls": m.controls } : {}),
  });

  useEffect(() => {
    change.current = onChange;
    selection.current = onSelection;
    paste.current = onPasteFiles;
    drop.current = onDropFiles;
    keys.current = onKey;
  }, [onChange, onSelection, onKey, onPasteFiles, onDropFiles]);

  useImperativeHandle(ref, () => ({
    undo: () => { if (view.current) undo(view.current); },
    redo: () => { if (view.current) redo(view.current); },
    focus: () => view.current?.focus(),
  }), []);

  useEffect(() => {
    const parent = host.current;
    if (!parent) return;
    const instance = new EditorView({
      parent,
      state: EditorState.create({
        doc: first.current,
        extensions: [
          ...editorExtensions({
            onChange: (doc) => change.current(doc),
            onSelection: (range) => selection.current?.(range),
            ariaLabel,
          }),
          attrs.current.of(EditorView.contentAttributes.of(ariaFor(menu))),
        ],
      }),
    });
    view.current = instance;
    return () => {
      instance.destroy();
      view.current = null;
    };
  }, [ariaLabel]);

  // Files are the app's to store, not the document's to draw: a paste or a drop that carries one is taken over
  // here and handed up, and the text that came with it is inserted by the app through the same command the
  // block editor uses. A paste of plain text is left to CodeMirror, which is what makes its own undo work.
  useEffect(() => {
    const parent = host.current;
    if (!parent) return;
    // Capture, on the host: a menu that is open takes the key before CodeMirror's own keymap can turn
    // ArrowDown into a line move or Enter into a newline.
    const onKeyDown = (event: KeyboardEvent) => {
      if (keys.current?.(event)) {
        event.preventDefault();
        event.stopPropagation();
      }
    };
    const onPaste = (event: ClipboardEvent) => {
      const files = Array.from(event.clipboardData?.files ?? []);
      if (!files.length) return;
      const text = event.clipboardData?.getData("text/plain") ?? "";
      event.preventDefault();
      paste.current?.(files, text);
    };
    const onDrop = (event: DragEvent) => {
      const files = Array.from(event.dataTransfer?.files ?? []);
      if (!files.length) return;
      // Without this the browser opens the dropped file and the note is left behind.
      event.preventDefault();
      drop.current?.(files);
    };
    const onDragOver = (event: DragEvent) => {
      if (event.dataTransfer?.types.includes("Files")) event.preventDefault();
    };
    parent.addEventListener("keydown", onKeyDown, true);
    parent.addEventListener("paste", onPaste);
    parent.addEventListener("drop", onDrop);
    parent.addEventListener("dragover", onDragOver);
    return () => {
      parent.removeEventListener("keydown", onKeyDown, true);
      parent.removeEventListener("paste", onPaste);
      parent.removeEventListener("drop", onDrop);
      parent.removeEventListener("dragover", onDragOver);
    };
  }, []);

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
      // In the history, and labelled: a command wrote this text, and one undo should take the whole of it back.
      userEvent: "input.replace",
    });
  }, [value]);

  useEffect(() => {
    const instance = view.current;
    if (!instance) return;
    instance.dispatch({ effects: attrs.current.reconfigure(EditorView.contentAttributes.of(ariaFor(menu))) });
    // `ariaFor` closes over ariaLabel, which does not change for a given surface.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [menu]);

  useEffect(() => {
    const instance = view.current;
    if (!instance || !caret) return;
    const last = instance.state.doc.length;
    const at = Math.min(Math.max(caret.at, 0), last);
    const head = Math.min(Math.max(caret.end, at), last);
    instance.dispatch({ selection: { anchor: at, head }, scrollIntoView: true });
    instance.focus();
  }, [caret]);

  return <div className={className ? `cm-surface ${className}` : "cm-surface"} ref={host} />;
});

export default CodeMirrorSurface;
