import type { Note } from "./notes";

/** What the note looked like when the person asked the AI for something. */
export type AssistSeen = { updated: number; content: string };

export const seenOf = (note: Note): AssistSeen => ({ updated: note.updated, content: note.content });

/** Why an AI result must not be applied, or null when it may be.
 *
 *  AI text is an edit to a note, never a replacement of it, and the note is the only copy. So the note
 *  is compared with the state the person saw when they asked: if it changed in the meantime, in this tab
 *  or another one, the result is refused instead of written over text the person has not read. */
export function assistRefusal(note: Note, seen: AssistSeen): string | null {
  if (note.updated !== seen.updated || note.content !== seen.content) {
    return "This note changed while the AI was working, so nothing was applied. Ask again and it will use the text as it is now.";
  }
  return null;
}

/** The note's text with the AI result added at the top or the end. The rest of the note is untouched. */
export function withAssistText(content: string, text: string, where: "top" | "end"): string {
  return where === "top" ? text + content : content.replace(/\s+$/, "") + text;
}
