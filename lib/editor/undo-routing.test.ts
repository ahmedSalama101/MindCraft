import { describe, expect, it } from "vitest";
import { afterCommand, afterTyping, undoRoute } from "./undo-routing";

describe("undo routing inside a note", () => {
  it("gives the browser the undo when the text was typed", () => {
    // Red first. Typed text has a native undo entry that knows the caret and the selection, and taking that
    // away is exactly what the `notTextField` context exists to prevent.
    expect(undoRoute({ inTextField: true, programmatic: false })).toBe("native");
  });

  it("takes the undo itself when a command wrote the text", () => {
    // A replace writes the value, so the browser has no entry to undo; the app's own history is the only
    // place the previous text exists.
    expect(undoRoute({ inTextField: true, programmatic: true })).toBe("app");
  });

  it("always takes it outside a text field", () => {
    expect(undoRoute({ inTextField: false, programmatic: false })).toBe("app");
    expect(undoRoute({ inTextField: false, programmatic: true })).toBe("app");
  });

  it("a replace sets the flag and the next keystroke clears it", () => {
    const replaced = afterCommand(false, "text.replaceAll");
    expect(replaced).toBe(true);
    expect(afterTyping(replaced)).toBe(false);
  });

  it("a command that is not a replace leaves the flag alone", () => {
    expect(afterCommand(false, "note.rename")).toBe(false);
    expect(afterCommand(true, "note.rename")).toBe(true);
  });

  it("every replace command sets it, including the cross-note one", () => {
    for (const id of ["text.replace", "text.replaceAll", "text.replaceAcross"]) {
      expect(afterCommand(false, id)).toBe(true);
    }
  });
});
