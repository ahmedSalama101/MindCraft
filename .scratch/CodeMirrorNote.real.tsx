"use client";
/** One note in CodeMirror 6: markdown source, line wrapping, and the live-preview decorations.
 *
 *  The document is the stored markdown, character for character: there is no parse on the way in and no
 *  serialise on the way out, which is the whole reason this editor is the candidate. `initial` is read once,
 *  on mount - switching notes remounts the component with a new key rather than pushing a new document into a
 *  live view, so an edit that has not been written yet can never be replaced under the person typing.
 */
import { useEffect, useRef } from "react";
import { EditorState } from "@codemirror/state";
import { EditorView, drawSelection, highlightActiveLine, keymap } from "@codemirror/view";
import { defaultKeymap, history, historyKeymap, indentWithTab } from "@codemirror/commands";
import { markdown } from "@codemirror/lang-markdown";
import { defaultHighlightStyle, syntaxHighlighting } from "@codemirror/language";
import { livePreview } from "@/lib/proto/live-preview";

export type Props = {
  /** The stored body. Read on mount only. */
  initial: string;
  /** Every document change, as the whole text, ready to store as it is. */
  onChange: (text: string) => void;
};

export default function CodeMirrorNote({ initial, onChange }: Props) {
  const host = useRef<HTMLDivElement | null>(null);
  const change = useRef(onChange);
  useEffect(() => {
    change.current = onChange;
  }, [onChange]);

  useEffect(() => {
    if (!host.current) return;
    const view = new EditorView({
      parent: host.current,
      state: EditorState.create({
        doc: initial,
        extensions: [
          history(),
          drawSelection(),
          highlightActiveLine(),
          EditorView.lineWrapping,
          markdown(),
          syntaxHighlighting(defaultHighlightStyle, { fallback: true }),
          keymap.of([...defaultKeymap, ...historyKeymap, indentWithTab]),
          EditorView.contentAttributes.of({ dir: "auto", spellcheck: "false", "aria-label": "Note body" }),
          livePreview,
          EditorView.updateListener.of((update) => {
            if (update.docChanged) change.current(update.state.doc.toString());
          }),
        ],
      }),
    });
    view.focus();
    return () => view.destroy();
  }, [initial]);

  return <div className="proto-cm" ref={host} />;
}
