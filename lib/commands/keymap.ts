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

/* ---- Rebinding ----------------------------------------------------------------------------------------
 *  A person's own shortcut is stored in the preferences as a string like "Mod+Shift+K" under the command id
 *  it replaces. Everything below is pure, so every rule can be tested without a DOM.
 */

/** The commands a person may rebind: exactly the ones that have a handler today. A binding in the table
 *  with no handler (bold, italic, save) is not offered, because a control that changes a shortcut which does
 *  nothing is a stub. Escape (`panel.close`) is not offered either: it has to keep closing things. */
export const REBINDABLE: { command: string; title: string }[] = [
  { command: "palette.toggle", title: "Command palette" },
  { command: "find.open", title: "Find in note" },
  { command: "find.replaceAll", title: "Find and replace in note" },
  { command: "edit.undo", title: "Undo" },
  { command: "edit.redo", title: "Redo" },
];

/** The name a person knows each command by, for every command in the table, rebindable or not. A message
 *  about a clash names the command that holds the key, and that may be Save or Bold, which cannot be rebound. */
const TITLES: Record<string, string> = {
  "save.flush": "Save",
  "format.bold": "Bold",
  "format.italic": "Italic",
  "panel.close": "Close panels",
};
export function commandTitle(command: string): string {
  return REBINDABLE.find((r) => r.command === command)?.title ?? TITLES[command] ?? command;
}

/** Keys that stay with the browser or with text editing. Stealing them would break copy and paste or leave
 *  a person unable to close the tab, and the browser would not let the page have some of them anyway. */
const RESERVED_WITH_MOD = new Set(["c", "v", "x", "a", "w", "t", "n", "q", "l", "r", "tab"]);

const NAMED_KEYS = new Set([
  "space", "escape", "enter", "tab", "backspace", "delete", "arrowup", "arrowdown", "arrowleft", "arrowright",
  "home", "end", "pageup", "pagedown",
  "f1", "f2", "f3", "f4", "f5", "f6", "f7", "f8", "f9", "f10", "f11", "f12",
]);

const PRETTY_KEY: Record<string, string> = {
  space: "Space", escape: "Esc", enter: "Enter", tab: "Tab", backspace: "Backspace", delete: "Delete",
  arrowup: "Up", arrowdown: "Down", arrowleft: "Left", arrowright: "Right",
  home: "Home", end: "End", pageup: "Page Up", pagedown: "Page Down",
};

/** The stored form: "Mod+Shift+K". Modifiers in a fixed order so equal strokes are equal strings. */
export function formatBinding(stroke: KeyStroke): string {
  const parts: string[] = [];
  if (stroke.mod) parts.push("Mod");
  if (stroke.alt) parts.push("Alt");
  if (stroke.shift) parts.push("Shift");
  const key = normaliseKey(stroke.key);
  parts.push(key.length === 1 ? key.toUpperCase() : key.replace(/^./, (c) => c.toUpperCase()));
  return parts.join("+");
}

/** The stored form back into a stroke, or null when it is not one this build understands. */
export function parseBinding(text: string): KeyStroke | null {
  if (typeof text !== "string") return null;
  const parts = text.split("+").map((p) => p.trim());
  if (parts.length === 0 || parts.some((p) => p === "")) {
    // "Mod++" is Mod and the plus key: only that exact shape is allowed to contain an empty part.
    if (!/^(Mod\+)?(Alt\+)?(Shift\+)?\+$/.test(text.trim())) return null;
    const lead = text.trim().slice(0, -1).split("+").filter(Boolean);
    return buildStroke(lead, "+");
  }
  return buildStroke(parts.slice(0, -1), parts[parts.length - 1]);
}

function buildStroke(modifiers: string[], rawKey: string): KeyStroke | null {
  const stroke: KeyStroke = { key: "" };
  const seen = new Set<string>();
  for (const m of modifiers) {
    const lower = m.toLowerCase();
    if (seen.has(lower)) return null;
    seen.add(lower);
    if (lower === "mod") stroke.mod = true;
    else if (lower === "alt") stroke.alt = true;
    else if (lower === "shift") stroke.shift = true;
    else return null;
  }
  const key = normaliseKey(rawKey);
  if (key.length !== 1 && !NAMED_KEYS.has(key)) return null;
  if (key.trim() === "" && key !== "space") return null;
  stroke.key = key;
  return stroke;
}

/** The stroke a keydown event is, or null while only a modifier is held (nothing to bind yet). */
export function strokeFromEvent(event: KeyEventLike): KeyStroke | null {
  const key = normaliseKey(event.key);
  if (["control", "shift", "alt", "meta", "altgraph", "os", "dead", "unidentified", "capslock"].includes(key)) return null;
  if (key.length !== 1 && !NAMED_KEYS.has(key)) return null;
  const stroke: KeyStroke = { key };
  if (event.metaKey || event.ctrlKey) stroke.mod = true;
  if (event.altKey) stroke.alt = true;
  if (event.shiftKey) stroke.shift = true;
  return stroke;
}

/** How a stroke reads in the palette and in Settings, in the same shape the table's own labels use. */
export function strokeLabel(stroke: KeyStroke): string {
  const key = normaliseKey(stroke.key);
  const pretty = PRETTY_KEY[key] ?? (key.length === 1 ? key.toUpperCase() : key.toUpperCase());
  return [stroke.shift ? "Shift" : "", stroke.alt ? "Alt" : "", stroke.mod ? "Cmd/Ctrl" : "", pretty].filter(Boolean).join(" ");
}

const sameKeys = (a: KeyStroke, b: KeyStroke) =>
  normaliseKey(a.key) === normaliseKey(b.key) && Boolean(a.mod) === Boolean(b.mod) && Boolean(a.shift) === Boolean(b.shift) && Boolean(a.alt) === Boolean(b.alt);

/** Two contexts can both fire for the same keypress. */
const overlap = (a: KeyContext, b: KeyContext) => a === "always" || b === "always" || a === b;

/** The default context of a command, so an override fires where the shortcut it replaces did. */
const contextOf = (command: string): KeyContext => BINDINGS.find((b) => b.command === command)?.context ?? "always";

/** Why a person's stroke cannot be used for `command`, in a sentence they can act on, or null when it can.
 *  `bindings` is what is in force now; the command's own current bindings are not a conflict with itself. */
export function bindingProblem(command: string, stroke: KeyStroke, bindings: Binding[] = BINDINGS): string | null {
  if (!REBINDABLE.some((r) => r.command === command)) return "That command cannot be rebound.";
  const key = normaliseKey(stroke.key);
  if (key === "escape") return "Esc has to stay free: it closes the panels.";
  if (!stroke.mod && !stroke.alt && !/^f([1-9]|1[0-2])$/.test(key)) {
    return "Hold Ctrl/Cmd or Alt as well, or the shortcut would fire while you are typing.";
  }
  if (stroke.mod && !stroke.alt && RESERVED_WITH_MOD.has(key)) {
    return `Ctrl/Cmd ${key.toUpperCase()} belongs to the browser or to copy and paste. Pick another.`;
  }
  const context = contextOf(command);
  const clash = bindings.find((b) => b.command !== command && sameKeys(b.stroke, stroke) && overlap(b.context, context));
  if (clash) {
    return `${strokeLabel(stroke)} already does "${commandTitle(clash.command)}". Change that one first.`;
  }
  return null;
}

/** The table with the person's own shortcuts applied. A command with an override loses all of its default
 *  strokes and gets the one it was given, in the context the default had. An override that is not a stroke,
 *  is not for a rebindable command, or would clash with another binding in force is ignored, so a restored
 *  backup or a hand-edited record can never leave the app with two commands on one key. */
export function effectiveBindings(overrides: Record<string, string> | undefined, base: Binding[] = BINDINGS): Binding[] {
  if (!overrides) return base;
  let table = base;
  for (const { command } of REBINDABLE) {
    const raw = overrides[command];
    if (raw === undefined) continue;
    const stroke = parseBinding(raw);
    if (!stroke || bindingProblem(command, stroke, table) !== null) continue;
    table = [
      { command, stroke, context: contextOf(command), label: strokeLabel(stroke) },
      ...table.filter((b) => b.command !== command),
    ];
  }
  return table;
}
