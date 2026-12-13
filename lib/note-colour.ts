import { type Note } from "./notes";
import { folderColor, resolveFolderHue } from "./folders";
import { parseFrontmatter } from "./frontmatter";
import { removeField, setField } from "./properties";
import { noteTags } from "./tags";
import { colourCss, parseColour, type StoredColour } from "./palette";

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

/** The colour a note carries of its own, as stored: a hue from an older build, or a colour somebody chose. */
export function noteColourFrom(content: string): StoredColour | null {
  const front = parseFrontmatter(content);
  if (!front) return null;
  const property = front.properties.find((p) => isColourKey(p.key));
  return property ? parseColour(property.values[0]) : null;
}

/** The hue a note carries of its own, or null when it has none. Kept for the places that ask about a hue
 *  rather than a colour; a note with a chosen colour answers with the hue that colour is closest to. */
export function noteHueFrom(content: string): number | null {
  const own = noteColourFrom(content);
  if (!own) return null;
  if (own.kind === "hue") return own.hue;
  return asHue(own.hex);
}

export const noteHue = (note: Note): number | null => noteHueFrom(note.content);
export const noteColour = (note: Note): StoredColour | null => noteColourFrom(note.content);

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

/** One colour group: a rule and the colour it gives.
 *
 *  The shape is the smallest one that answers both questions he asked - "tagged #work is amber" and "in this
 *  folder is teal". One kind, one value, one hue. A rule list rather than a map, because order is the whole
 *  point: the first rule that matches decides, so "everything in Projects is teal, except #urgent which is
 *  red" is expressible by putting the narrower rule first.
 *
 *  It lives in the graph's settings, not in the notes: a group is a way of looking at the graph, and it must
 *  never write a colour into a note's frontmatter. A colour he set on a note by hand still wins over every
 *  rule, which is the same "his edit wins" rule the rest of the app follows. */
export type ColourGroup = {
  /** What the rule looks at. `tag` matches one of the note's tags, `folder` matches the note's folder and
   *  anything under it. */
  kind: "tag" | "folder";
  /** The tag without its #, or the folder's name. Compared case-insensitively. */
  value: string;
  /** 0-359. */
  hue: number;
};

/** Whether one group matches this note. */
export function groupMatches(note: Note, group: ColourGroup): boolean {
  const value = group.value.trim().toLowerCase().replace(/^#/, "");
  if (!value) return false;
  if (group.kind === "tag") return noteTags(note).some((t) => t.toLowerCase() === value);
  const folder = note.folder.trim().toLowerCase();
  return folder === value || folder.startsWith(`${value}/`);
}

/** The first group that matches, or null. Order is the rule. */
export function groupHue(note: Note, groups: readonly ColourGroup[] | undefined): number | null {
  if (!groups || groups.length === 0) return null;
  for (const group of groups) if (groupMatches(note, group)) return group.hue;
  return null;
}

/** The colour a note is drawn in: its own if it has one, then the first colour group that matches, then its
 *  folder's, and null when none of those apply, so a caller can fall back to its own palette. */
export type ColourBy = "note" | "folder" | "tag";

export function noteColor(
  note: Note,
  folderHues: Record<string, number | string> | undefined,
  groups?: readonly ColourGroup[],
  by: ColourBy = "note",
): string | null {
  const own = colourCss(noteColour(note));
  const inFolder = note.folder ? folderColor(note.folder, folderHues) : null;
  const tag = noteTags(note)[0];
  const tagColour = tag ? `rgb(var(${tagColourVar(tag)}))` : null;
  if (by === "folder") return groupColour(note, groups) ?? inFolder;
  if (by === "tag") return groupColour(note, groups) ?? tagColour;
  // Note colour, the default: the note's own, then a rule he wrote, then the folder it sits in. A colour set on
  // the note by hand still beats every rule, which is the rule the rest of the app follows.
  if (own) return own;
  return groupColour(note, groups) ?? inFolder;
}

/** A rule's colour, as a CSS colour, or null when no rule matches. */
function groupColour(note: Note, groups: readonly ColourGroup[] | undefined): string | null {
  const grouped = groupHue(note, groups);
  return grouped === null ? null : `hsl(${grouped} 62% 52%)`;
}

/** The hue the palette should show as chosen: the note's own, or the one it inherits from its folder. */
/** The value the picker should show as chosen: the note's own colour, or the folder's hue it inherits. */
export function chosenColour(note: Note, folderHues: Record<string, number | string> | undefined): number | string | null {
  const own = noteColour(note);
  if (own) return own.kind === "hue" ? own.hue : own.hex;
  return note.folder ? resolveFolderHue(note.folder, folderHues) : null;
}

export function chosenHue(note: Note, folderHues: Record<string, number | string> | undefined): number | null {
  const own = noteHue(note);
  if (own !== null) return own;
  return note.folder ? resolveFolderHue(note.folder, folderHues) : null;
}

/** The note's text with its colour set to `hue`, or with the colour taken out when it is null. The block is
 *  written through the same property writer the panel uses, so a note with other properties keeps them and
 *  keeps their order. */
export function withNoteColour(content: string, value: number | string | null): string {
  if (value === null) return removeField(content, NOTE_COLOUR_KEY);
  // A hue stays a number, which is what an older build wrote and what a note's colour has always been; a colour
  // somebody chose is written as its hex. Either way it is a value in the note's own frontmatter.
  return typeof value === "number"
    ? setField(content, { key: NOTE_COLOUR_KEY, type: "number", values: [String(Math.round(value))] })
    : setField(content, { key: NOTE_COLOUR_KEY, type: "text", values: [value] });
}

/** The six muted hues a tag can take, by name, so one reader answers "what colour is this" for the graph, the
 *  list dot and the note's edge tab at once. The values live in the theme's tokens (--tag-1..6), which is what
 *  makes them muted and legible in both themes instead of six colours picked for one background. */
export const TAG_COLOUR_VARS = ["--tag-1", "--tag-2", "--tag-3", "--tag-4", "--tag-5", "--tag-6"] as const;

/** Which of them a tag gets: a stable hash of the tag's own text, so the same tag is the same colour on every
 *  device and in every space, and renaming a tag is the only thing that changes it. */
export function tagColourVar(tag: string): string {
  const key = tag.trim().toLowerCase().replace(/^#/, "");
  let h = 2166136261;
  for (let i = 0; i < key.length; i += 1) {
    h ^= key.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return TAG_COLOUR_VARS[(h >>> 0) % TAG_COLOUR_VARS.length];
}
