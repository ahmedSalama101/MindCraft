/** Who owns Ctrl/⌘+Z inside the note body.
 *
 *  Undo is bound to the `notTextField` context, which is right for text a person typed: the browser's own
 *  field undo knows the caret and the selection, and replacing it with ours would be a downgrade. A replace
 *  is the exception. It writes the textarea's value from a command, so the browser has no entry for it and
 *  Ctrl+Z inside the note does nothing - which is the first thing anyone tries after a replace.
 *
 *  So the app remembers one bit: was the last write to this text a command's, rather than typing? While it
 *  is set, undo and redo act on the app's history even inside the field; the first real keystroke clears it
 *  and native field undo takes over again. The rule is here, pure, so it can be tested without a DOM.
 */

export type UndoRoute = "app" | "native";

export type UndoContext = {
  /** Where the key was pressed: inside a text field, or anywhere else. */
  inTextField: boolean;
  /** True only for the note's own body. Every other field - the title, the search box, the find field - keeps
   *  the browser's undo, always: the bit below is about one element, and a body replace is not their history
   *  to reverse. */
  isNoteBody: boolean;
  /** True when the last write to that body came from a command rather than from typing. */
  programmatic: boolean;
};

/** Which undo should run. Outside a field it is always ours. Inside one it is ours only in the note body,
 *  and only while a command owns that body's text. */
export function undoRoute(ctx: UndoContext): UndoRoute {
  if (!ctx.inTextField) return "app";
  if (!ctx.isNoteBody) return "native";
  return ctx.programmatic ? "app" : "native";
}

/** The commands that rewrite text rather than receiving it one keystroke at a time. Only these set the
 *  flag: `text.edit` is typing, and a rename or a move never touches the body. */
const REPLACE_COMMANDS = new Set(["text.replace", "text.replaceAll", "text.replaceAcross"]);

/** The flag after a command ran. A replace sets it; anything else leaves it as it was, because a rename in
 *  the sidebar must not make the next Ctrl+Z in the body jump into the app's history. */
export function afterCommand(current: boolean, commandId: string): boolean {
  return REPLACE_COMMANDS.has(commandId) ? true : current;
}

/** The flag after a keystroke in the note. Typing means the field owns its own undo again. */
export function afterTyping(_current: boolean): boolean {
  return false;
}
