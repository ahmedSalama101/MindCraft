import { describe, expect, it } from "vitest";
import { BINDINGS, REBINDABLE, bindingProblem, commandTitle, effectiveBindings, formatBinding, labelFor, normaliseKey, parseBinding, resolve, strokeFromEvent, type Binding, type KeyEventLike } from "./keymap";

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

  it("covers the shortcuts Phase 1B starts with, and no key that does nothing", () => {
    expect(BINDINGS.map((b) => b.command)).toEqual([
      "palette.toggle", "edit.undo", "edit.redo", "edit.redo",
      "find.open", "find.replaceAll", "panel.close",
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

describe("rebinding: the stored form", () => {
  it("round-trips every stroke the app can bind", () => {
    const strokes = [
      { key: "k", mod: true },
      { key: "p", mod: true, shift: true },
      { key: "j", alt: true },
      { key: "j", mod: true, alt: true, shift: true },
      { key: "f5" },
      { key: "arrowup", mod: true },
      { key: "space", alt: true },
      { key: "+", mod: true },
    ];
    for (const stroke of strokes) {
      const text = formatBinding(stroke);
      expect(parseBinding(text), text).toEqual(stroke);
    }
    expect(formatBinding({ key: "k", mod: true })).toBe("Mod+K");
  });

  it("refuses text that is not a stroke, rather than guessing", () => {
    for (const bad of ["", "Mod", "Mod+", "Hyper+K", "Mod+Mod+K", "Mod+Kk", "Mod+Nope", "K+Mod"]) {
      expect(parseBinding(bad), JSON.stringify(bad)).toBeNull();
    }
    expect(parseBinding(7 as unknown as string)).toBeNull();
  });

  it("reads a stroke from a keydown, and waits while only a modifier is held", () => {
    expect(strokeFromEvent({ key: "Control", ctrlKey: true })).toBeNull();
    expect(strokeFromEvent({ key: "Shift", shiftKey: true })).toBeNull();
    expect(strokeFromEvent({ key: "K", ctrlKey: true, shiftKey: true })).toEqual({ key: "k", mod: true, shift: true });
    expect(strokeFromEvent({ key: "j", metaKey: true })).toEqual({ key: "j", mod: true });
    expect(strokeFromEvent({ key: "Dead" })).toBeNull();
  });
});

describe("rebinding: what may be bound", () => {
  it("offers only commands that have a handler, and never Escape", () => {
    const commands = REBINDABLE.map((r) => r.command);
    expect(commands).toEqual(["palette.toggle", "find.open", "find.replaceAll", "edit.undo", "edit.redo"]);
    expect(commands).not.toContain("panel.close");
    expect(commands).not.toContain("format.bold");
  });

  it("accepts a free chord", () => {
    expect(bindingProblem("palette.toggle", { key: "j", mod: true })).toBeNull();
    expect(bindingProblem("palette.toggle", { key: "p", alt: true })).toBeNull();
    expect(bindingProblem("find.open", { key: "f3" })).toBeNull();
  });

  it("refuses a bare key, because it would fire while typing", () => {
    expect(bindingProblem("palette.toggle", { key: "j" })).toMatch(/Ctrl\/Cmd or Alt/);
    expect(bindingProblem("palette.toggle", { key: "j", shift: true })).toMatch(/Ctrl\/Cmd or Alt/);
  });

  it("refuses keys that belong to the browser or to copy and paste", () => {
    for (const key of ["c", "v", "x", "a", "w", "t", "n", "q", "l", "r"]) {
      expect(bindingProblem("palette.toggle", { key, mod: true }), key).toMatch(/belongs to the browser/);
    }
  });

  it("refuses Escape and a command that cannot be rebound", () => {
    expect(bindingProblem("palette.toggle", { key: "escape", mod: true })).toMatch(/Esc/);
    expect(bindingProblem("panel.close", { key: "j", mod: true })).toMatch(/cannot be rebound/);
    expect(bindingProblem("format.bold", { key: "j", mod: true })).toMatch(/cannot be rebound/);
  });

  it("names the command that already owns the key", () => {
    expect(bindingProblem("find.open", { key: "k", mod: true })).toMatch(/"Command palette"/);
    expect(bindingProblem("palette.toggle", { key: "f", mod: true, shift: true })).toMatch(/"Find and replace in note"/);
    // Redo's second default (Ctrl Y) is a binding in force too.
    expect(bindingProblem("find.open", { key: "y", mod: true })).toMatch(/"Redo"/);
  });

  it("does not count a command's own current key as a clash", () => {
    expect(bindingProblem("palette.toggle", { key: "k", mod: true })).toBeNull();
  });

  it("lets two commands share a key when their contexts can never both fire", () => {
    // Undo only fires outside a text field; a binding that only fires inside one cannot collide with it.
    const table: Binding[] = [{ command: "x.inside", stroke: { key: "u", mod: true }, context: "textField", label: "" }];
    expect(bindingProblem("edit.undo", { key: "u", mod: true }, table)).toBeNull();
  });
});

describe("rebinding: the table in force", () => {
  it("is the default table when there are no overrides", () => {
    expect(effectiveBindings(undefined)).toBe(BINDINGS);
    expect(effectiveBindings({})).toEqual(BINDINGS);
  });

  it("moves a command to the new key, and the old key stops working", () => {
    const table = effectiveBindings({ "palette.toggle": "Mod+J" });
    expect(resolve({ key: "j", ctrlKey: true }, "other", table)?.command).toBe("palette.toggle");
    expect(resolve({ key: "k", ctrlKey: true }, "other", table)).toBeNull();
    expect(labelFor("palette.toggle", table)).toBe("Cmd/Ctrl J");
  });

  it("replaces every default stroke of a command, not just the first (redo has two)", () => {
    const table = effectiveBindings({ "edit.redo": "Mod+Alt+R" });
    expect(resolve({ key: "y", ctrlKey: true }, "other", table)).toBeNull();
    expect(resolve({ key: "z", ctrlKey: true, shiftKey: true }, "other", table)).toBeNull();
    expect(resolve({ key: "r", ctrlKey: true, altKey: true }, "other", table)?.command).toBe("edit.redo");
  });

  it("keeps the context the default had: undo still does nothing inside a text field", () => {
    const table = effectiveBindings({ "edit.undo": "Mod+Alt+U" });
    expect(resolve({ key: "u", ctrlKey: true, altKey: true }, "textField", table)).toBeNull();
    expect(resolve({ key: "u", ctrlKey: true, altKey: true }, "other", table)?.command).toBe("edit.undo");
  });

  it("leaves every command the person did not touch on its default", () => {
    const table = effectiveBindings({ "palette.toggle": "Mod+J" });
    expect(resolve({ key: "f", ctrlKey: true }, "textField", table)?.command).toBe("find.open");
    expect(resolve({ key: "Escape" }, "other", table)?.command).toBe("panel.close");
  });

  it("ignores an override that is not a stroke, is for another command, or would clash, so two commands never share a key", () => {
    const table = effectiveBindings({
      "palette.toggle": "banana",
      "find.open": "Mod+Shift+F", // the find-and-replace default
      "note.new": "Mod+J", // not rebindable
      "edit.undo": "Mod+C", // copy
    });
    expect(table).toEqual(BINDINGS);
  });

  it("never lets two overrides take the same key", () => {
    const table = effectiveBindings({ "palette.toggle": "Mod+J", "find.open": "Mod+J" });
    const owners = table.filter((b) => b.stroke.key === "j" && b.stroke.mod).map((b) => b.command);
    expect(owners).toEqual(["palette.toggle"]);
    expect(resolve({ key: "f", ctrlKey: true }, "textField", table)?.command).toBe("find.open");
  });

  it("shows the person's own key in the palette label", () => {
    expect(labelFor("find.open", effectiveBindings({ "find.open": "Alt+F3" }))).toBe("Alt F3");
  });
});

describe("naming the command that holds a key", () => {
  it("uses the real title for every table binding, never the raw id", () => {
    expect(bindingProblem("find.open", { key: "k", mod: true })).toMatch(/already does "Command palette"\. Change that one first\./);
    expect(bindingProblem("find.open", { key: "z", mod: true })).toMatch(/"Undo"/);
    // Bold, italic and save are no longer in the table, so their keys are free to rebind.
    for (const key of ["b", "i", "s"]) {
      expect(bindingProblem("find.open", { key, mod: true })).toBeNull();
    }
    for (const b of BINDINGS) {
      expect(commandTitle(b.command), b.command).not.toMatch(/\./);
    }
    expect(commandTitle("edit.undo")).toBe("Undo");
  });
});
