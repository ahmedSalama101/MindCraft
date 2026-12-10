import { type Note } from "./notes";
import { folderColor, resolveFolderHue } from "./folders";
import { parseFrontmatter } from "./frontmatter";
import { removeField, setField } from "./properties";

/** A note's colour, in one place.
 *
 *  The same rule the folders follow (lib/folders.ts): one reader answers "what colour is this", and every
 *  place that draws a note asks it. The dot on the row, the tab on the open note's edge and the node in the
 *  graph call `noteColor`, so they cannot disagree, and changing a colour changes all three at once.
 *
 *  Where it lives is decided by what a note is: a folder is not a file, so its colour is a preference
 *  (`settings.folderHues`); a note is a file, so its colour is written into the note's own frontmatter as a
 *  hue and travels with it through a backup or a sync. It is deliberately not a row in the properties panel:
 *  a colour is picked from a palette, not typed as a value.
 */

/** The property a note's colour is written under. */
export const NOTE_COLOUR_KEY = "color";

/** Whether a property name is the colour, which the panel leaves out and the palette owns. */
export const isColourKey = (key: string) => key.trim().toLowerCase() === NOTE_COLOUR_KEY;

/** A hue that is a whole number of degrees, or null when the value is not a hue at all. */
const asHue = (raw: unknown): number | null => {
  const n = Number(String(raw ?? "").trim());
  if (!Number.isFinite(n)) return null;
  return ((Math.round(n) % 360) + 360) % 360;
};

/** The hue a note carries of its own, or null when it has none. */
export function noteHueFrom(content: string): number | null {
  const front = parseFrontmatter(content);
  if (!front) return null;
  const property = front.properties.find((p) => isColourKey(p.key));
  return property ? asHue(property.values[0]) : null;
}

export const noteHue = (note: Note): number | null => noteHueFrom(note.content);

/** The seeded welcome note, with the colour property taken out of it.
 *
 *  Older builds seeded that note with a colour of its own, and it surfaced as a "color" row in the note's
 *  properties - the one place a colour was never supposed to be. Only a note titled exactly the seed title is
 *  touched, and only its colour key: anything else in that note, including words he added to it, is left
 *  alone, and no other note is read for this at all. `updated` is deliberately not moved, so a migration is
 *  not mistaken for him editing the note this week. */
export const WELCOME_TITLE = "Welcome to MindCraft";
export function migrateWelcomeColour(notes: Note[]): Note[] {
  let changed = false;
  const out = notes.map((note) => {
    if (note.title !== WELCOME_TITLE) return note;
    const front = parseFrontmatter(note.content);
    if (!front || !front.properties.some((property) => isColourKey(property.key))) return note;
    changed = true;
    return { ...note, content: removeField(note.content, NOTE_COLOUR_KEY) };
  });
  return changed ? out : notes;
}

/** The colour a note is drawn in: its own if it has one, its folder's otherwise, and null when it has
 *  neither (an unfiled note with no colour of its own), so a caller can fall back to its own palette. */
export function noteColor(note: Note, folderHues: Record<string, number> | undefined): string | null {
  const own = noteHue(note);
  if (own !== null) return `hsl(${own} 62% 52%)`;
  return note.folder ? folderColor(note.folder, folderHues) : null;
}

/** The hue the palette should show as chosen: the note's own, or the one it inherits from its folder. */
export function chosenHue(note: Note, folderHues: Record<string, number> | undefined): number | null {
  const own = noteHue(note);
  if (own !== null) return own;
  return note.folder ? resolveFolderHue(note.folder, folderHues) : null;
}

/** The note's text with its colour set to `hue`, or with the colour taken out when it is null. The block is
 *  written through the same property writer the panel uses, so a note with other properties keeps them and
 *  keeps their order. */
export function withNoteColour(content: string, hue: number | null): string {
  if (hue === null) return removeField(content, NOTE_COLOUR_KEY);
  return setField(content, { key: NOTE_COLOUR_KEY, type: "number", values: [String(Math.round(hue))] });
}
