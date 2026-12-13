import type { Msg } from "./ai";

/** What the editor can do to the words a person has selected. Two verbs: a selection is short, and a long
 *  menu over one sentence is a menu nobody reads. Both reply with the text alone, so what comes back can
 *  replace the selection without a sentence of explanation inside the note. */
export const SELECTION_ACTIONS = {
  summarize: {
    label: "Summarize",
    instruction:
      "Summarize the selected text in one or two sentences, in the language it is written in. Reply with the summary only: no preamble, no quotation marks.",
  },
  shorten: {
    label: "Shorten",
    instruction:
      "Rewrite the selected text shorter without losing what it says, in the language it is written in. Reply with the rewritten text only: no preamble, no quotation marks.",
  },
} as const;

export type SelectionAction = keyof typeof SELECTION_ACTIONS;

/** What one selection may carry. A selection of a whole note is the note, and the note-level actions already
 *  exist; this keeps one stray Ctrl+A from sending an entire long note through a path built for a sentence. */
export const SELECTION_LIMIT = 4000;

/** Why there is nothing to do with this selection, or null when there is. Written for a person. */
export function selectionProblem(text: string): string | null {
  const trimmed = text.trim();
  if (!trimmed) return "Select some text first.";
  if (!/\p{L}/u.test(trimmed)) return "There is no text in that selection.";
  if (trimmed.length < 12) return "Select a sentence, not a word.";
  return null;
}

/** What gets sent: the selection, and nothing else. The note around it is not the model's business. */
export function selectionMessages(action: SelectionAction, text: string): Msg[] {
  void action;
  return [{ role: "user", content: text.slice(0, SELECTION_LIMIT) }];
}

export const selectionSystem = (action: SelectionAction) => SELECTION_ACTIONS[action].instruction;

/** The note with the selection replaced by `text`. Everything outside the range is untouched, and a range
 *  this note no longer has is refused rather than written somewhere else. */
export function replaceSelection(content: string, start: number, end: number, text: string): string | null {
  if (!Number.isInteger(start) || !Number.isInteger(end)) return null;
  if (start < 0 || end > content.length || start >= end) return null;
  return content.slice(0, start) + text + content.slice(end);
}
