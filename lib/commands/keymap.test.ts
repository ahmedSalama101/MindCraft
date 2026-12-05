import { describe, expect, it } from "vitest";
import { BINDINGS, labelFor, normaliseKey, resolve, type Binding, type KeyEventLike } from "./keymap";

/** Turns a table row into the event a browser would send for it. */
const eventFor = (stroke: Binding["stroke"]): KeyEventLike => ({
  key: stroke.key,
  metaKey: Boolean(stroke.mod),
  ctrlKey: false,
  shiftKey: Boolean(stroke.shift),
  altKey: Boolean(stroke.alt),
  isComposing: false,
});

describe("BINDINGS", () => {
  it("maps every shortcut to a command and a label a person can read", () => {
    for (const binding of BINDINGS) {
      expect(binding.command).toMatch(/^[a-z]+\.[a-zA-Z]+$/);
      expect(binding.label.trim().length).toBeGreaterThan(0);
    }
  });

  it("has no two bindings for the same stroke in the same context", () => {
    const seen = new Set<string>();
    for (const b of BINDINGS) {
      const key = [b.context, b.stroke.key, b.stroke.mod ? "mod" : "", b.stroke.shift ? "shift" : "", b.stroke.alt ? "alt" : ""].join("|");
      expect(seen.has(key), `duplicate binding for ${key}`).toBe(false);
      seen.add(key);
    }
  });

  it("covers the ten shortcuts Phase 1B starts with", () => {
    expect(BINDINGS.map((b) => b.command)).toEqual([
      "palette.toggle", "edit.undo", "edit.redo", "edit.redo", "format.bold",
      "format.italic", "find.open", "find.replaceAll", "save.flush", "panel.close",
    ]);
  });
});

describe("resolve", () => {
  it("fires every binding in the table, in the focus it declares", () => {
    for (const binding of BINDINGS) {
      const firesInAField = binding.context !== "notTextField";
      expect(resolve(eventFor(binding.stroke), "other")).toBe(binding);
      expect(resolve(eventFor(binding.stroke), "textField")).toBe(firesInAField ? binding : null);
    }
  });

  it("leaves Cmd+Z and its redo partners to the text field they are pressed in", () => {
    // The table is the only owner of the keyboard now. A text field keeps the browser's own undo, which
    // knows the caret, and a search box has nothing of ours to reverse.
    expect(resolve({ key: "z", metaKey: true }, "textField")).toBeNull();
    expect(resolve({ key: "z", metaKey: true, shiftKey: true }, "textField")).toBeNull();
    expect(resolve({ key: "y", ctrlKey: true }, "textField")).toBeNull();
    expect(resolve({ key: "z", metaKey: true }, "other")?.command).toBe("edit.undo");
  });

  it("treats Ctrl as the modifier off a Mac", () => {
    const onMac = resolve({ key: "z", metaKey: true }, "other");
    const elsewhere = resolve({ key: "z", ctrlKey: true }, "other");
    expect(onMac?.command).toBe("edit.undo");
    expect(elsewhere?.command).toBe("edit.undo");
  });

  it("keeps undo and redo apart", () => {
    expect(resolve({ key: "z", metaKey: true }, "other")?.command).toBe("edit.undo");
    expect(resolve({ key: "z", metaKey: true, shiftKey: true }, "other")?.command).toBe("edit.redo");
    expect(resolve({ key: "y", ctrlKey: true }, "other")?.command).toBe("edit.redo");
  });

  it("does not fire a modified shortcut without the modifier", () => {
    expect(resolve({ key: "z" }, "other")).toBeNull();
    expect(resolve({ key: "k" }, "textField")).toBeNull();
  });

  it("does not fire while an input method is composing", () => {
    for (const binding of BINDINGS) {
      expect(resolve({ ...eventFor(binding.stroke), isComposing: true }, "textField")).toBeNull();
    }
  });

  it("lets Escape through wherever focus is", () => {
    expect(resolve({ key: "Escape" }, "textField")?.command).toBe("panel.close");
    expect(resolve({ key: "Esc" }, "other")?.command).toBe("panel.close");
  });

  it("returns null for a key that is not bound", () => {
    expect(resolve({ key: "q", metaKey: true }, "other")).toBeNull();
  });

  it("honours the context of a text-field-only binding", () => {
    const bindings: Binding[] = [{ command: "format.bold", stroke: { key: "b", mod: true }, context: "textField", label: "Cmd/Ctrl B" }];
    expect(resolve({ key: "b", metaKey: true }, "textField", bindings)?.command).toBe("format.bold");
    expect(resolve({ key: "b", metaKey: true }, "other", bindings)).toBeNull();
  });

  it("honours the context of a binding that must stay out of text fields", () => {
    const bindings: Binding[] = [{ command: "palette.toggle", stroke: { key: "/" }, context: "notTextField", label: "/" }];
    expect(resolve({ key: "/" }, "other", bindings)?.command).toBe("palette.toggle");
    expect(resolve({ key: "/" }, "textField", bindings)).toBeNull();
  });

  it("accepts a custom table instead of the shipped one", () => {
    expect(resolve({ key: "z", metaKey: true }, "other", [])).toBeNull();
  });
});

describe("normaliseKey", () => {
  it("maps the names browsers disagree about onto one name", () => {
    expect(normaliseKey("Escape")).toBe("escape");
    expect(normaliseKey("Esc")).toBe("escape");
    expect(normaliseKey(" ")).toBe("space");
    expect(normaliseKey("Spacebar")).toBe("space");
    expect(normaliseKey("Del")).toBe("delete");
    expect(normaliseKey("ArrowUp")).toBe("arrowup");
    expect(normaliseKey("A")).toBe("a");
  });
});

describe("labelFor", () => {
  it("returns the label of the first binding for a command", () => {
    expect(labelFor("edit.undo")).toBe("Cmd/Ctrl Z");
    expect(labelFor("edit.redo")).toBe("Shift Cmd/Ctrl Z");
  });

  it("returns null when a command has no shortcut", () => {
    expect(labelFor("note.create")).toBeNull();
  });
});
