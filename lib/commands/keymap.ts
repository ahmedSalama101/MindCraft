/** The keyboard layer. ADR-0014: a shortcut is a binding to a registered command id and holds no logic
 *  of its own. This module is a table plus one pure resolver, so every binding can be tested without a
 *  DOM, and adding a shortcut is a row, not a handler.
 */

export type KeyStroke = {
  /** Lower case, or one of: space, escape, enter, tab, arrowup, arrowdown, arrowleft, arrowright. */
  key: string;
  /** Cmd on a Mac, Ctrl elsewhere. One flag, because the same binding has to work on both. */
  mod?: boolean;
  shift?: boolean;
  alt?: boolean;
};

/** Where a binding is allowed to fire.
 *  `always` fires wherever focus is, which is what Cmd-based shortcuts mean.
 *  `textField` fires only while a text field has focus.
 *  `notTextField` fires only while one does not, which is what a bare key such as "/" must use. */
export type KeyContext = "always" | "textField" | "notTextField";

export type Binding = {
  /** The command id the shortcut dispatches. */
  command: string;
  stroke: KeyStroke;
  context: KeyContext;
  /** Shown in the palette and in a menu, so it must read the way the user types it. */
  label: string;
};

export type FocusKind = "textField" | "other";

export type KeyEventLike = {
  key: string;
  metaKey?: boolean;
  ctrlKey?: boolean;
  shiftKey?: boolean;
  altKey?: boolean;
  /** True while an input method is composing. A shortcut must never fire mid-composition. */
  isComposing?: boolean;
};

/** The set Phase 1B starts with. Every one of these maps to a command that exists or lands with the
 *  editor; none of them carries a handler of its own. */
export const BINDINGS: Binding[] = [
  { command: "palette.toggle", stroke: { key: "k", mod: true }, context: "always", label: "Cmd/Ctrl K" },
  // Undo and redo are `notTextField`, not `always`: inside a text field Ctrl/⌘+Z belongs to the browser's
  // own text undo, which knows the caret and the selection, and in a search box there is nothing of ours to
  // reverse. This is the behaviour main had, moved from a second listener into the table.
  { command: "edit.undo", stroke: { key: "z", mod: true }, context: "notTextField", label: "Cmd/Ctrl Z" },
  { command: "edit.redo", stroke: { key: "z", mod: true, shift: true }, context: "notTextField", label: "Shift Cmd/Ctrl Z" },
  { command: "edit.redo", stroke: { key: "y", mod: true }, context: "notTextField", label: "Ctrl Y" },
  { command: "format.bold", stroke: { key: "b", mod: true }, context: "always", label: "Cmd/Ctrl B" },
  { command: "format.italic", stroke: { key: "i", mod: true }, context: "always", label: "Cmd/Ctrl I" },
  { command: "find.open", stroke: { key: "f", mod: true }, context: "always", label: "Cmd/Ctrl F" },
  { command: "find.replaceAll", stroke: { key: "f", mod: true, shift: true }, context: "always", label: "Shift Cmd/Ctrl F" },
  { command: "save.flush", stroke: { key: "s", mod: true }, context: "always", label: "Cmd/Ctrl S" },
  { command: "panel.close", stroke: { key: "escape" }, context: "always", label: "Esc" },
];

/** Maps the names browsers actually report onto the names the table uses, so a binding does not have to
 *  know that Escape arrives as "Esc" in one engine and "Escape" in another. */
export function normaliseKey(key: string): string {
  const k = key.length === 1 ? key.toLowerCase() : key.toLowerCase();
  if (k === "esc") return "escape";
  if (k === "spacebar" || k === " ") return "space";
  if (k === "del") return "delete";
  return k;
}

const sameStroke = (stroke: KeyStroke, event: KeyEventLike) => {
  const mod = Boolean(event.metaKey || event.ctrlKey);
  return (
    normaliseKey(stroke.key) === normaliseKey(event.key) &&
    Boolean(stroke.mod) === mod &&
    Boolean(stroke.shift) === Boolean(event.shiftKey) &&
    Boolean(stroke.alt) === Boolean(event.altKey)
  );
};

/** The binding this event fires, or null. Returns null while an input method is composing, so an Arabic
 *  or Japanese composition can never be cut short by a shortcut. */
export function resolve(
  event: KeyEventLike,
  focus: FocusKind,
  bindings: Binding[] = BINDINGS,
): Binding | null {
  if (event.isComposing) return null;
  const inTextField = focus === "textField";
  for (const binding of bindings) {
    if (binding.context === "textField" && !inTextField) continue;
    if (binding.context === "notTextField" && inTextField) continue;
    if (sameStroke(binding.stroke, event)) return binding;
  }
  return null;
}

/** What a menu shows next to a command, or null when it has no shortcut. First binding wins, which is
 *  why the table lists the primary one first. */
export function labelFor(command: string, bindings: Binding[] = BINDINGS): string | null {
  return bindings.find((b) => b.command === command)?.label ?? null;
}
