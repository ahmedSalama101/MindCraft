/** An empty note has to say what it is for. The old surface carried a hint in its textarea placeholder; the
 *  swap put nothing in its place, so a new note was a blank area with a caret and no words. This mounts the
 *  real extension set in jsdom and reads what the surface draws, rather than trusting the list.
 */
import { EditorState } from "@codemirror/state";
import { EditorView } from "@codemirror/view";
import { describe, expect, it } from "vitest";
import { EMPTY_NOTE_HINT, editorExtensions } from "./codemirror-setup";

function mount(doc: string, readOnly = false): { view: EditorView; parent: HTMLElement } {
  const parent = document.createElement("div");
  document.body.append(parent);
  const view = new EditorView({
    parent,
    state: EditorState.create({ doc, extensions: editorExtensions({ readOnly }) }),
  });
  return { view, parent };
}

describe("an empty note", () => {
  it("says what to do with itself, in the words the old surface used", () => {
    const { view, parent } = mount("");
    const hint = parent.querySelector(".cm-placeholder");
    expect(hint?.textContent).toBe(EMPTY_NOTE_HINT);
    expect(EMPTY_NOTE_HINT).toContain("[[double brackets]]");
    view.destroy();
    parent.remove();
  });

  it("says nothing once there is text", () => {
    const { view, parent } = mount("One line is enough.\n");
    expect(parent.querySelector(".cm-placeholder")).toBeNull();
    view.destroy();
    parent.remove();
  });

  it("is not asked to start writing while it is only being read", () => {
    const { view, parent } = mount("", true);
    expect(parent.querySelector(".cm-placeholder")).toBeNull();
    view.destroy();
    parent.remove();
  });
});
