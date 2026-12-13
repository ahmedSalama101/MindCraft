import { type Note, activeNotes } from "./notes";

/** The folder a bookmark lives in. A bookmark is a note, not a second kind of record: the Bookmarks pane
 *  is a filter over the notes in this folder, with the URL as the first line of the note's body and the
 *  page's text after it (lib/bookmark-note.ts). Keeping the name in one place is what stops the pane, the
 *  favourites list and anything added later from disagreeing about what a bookmark is. */
export const BOOKMARKS_FOLDER = "Bookmarks";

export const isBookmark = (note: Note) => note.folder === BOOKMARKS_FOLDER;

/** A favourite is a timestamp, so a note written before favourites existed reads as not one. */
export const isFavourite = (note: Note) => typeof note.favouritedAt === "number" && note.favouritedAt > 0;

/** When it was favourited, or undefined. The list orders by this, so it is the one number a surface needs. */
export const favouriteAt = (note: Note): number | undefined => (isFavourite(note) ? note.favouritedAt : undefined);

/** The favourites of one notebook, newest first. Trashed notes are out: the list is a view of what a
 *  person can open, and a star on a note in the trash would be a row that leads nowhere. The order is
 *  total (title breaks a tie), so two notes favourited in the same millisecond cannot swap places between
 *  renders. */
export function favouritedNotes(notes: Note[]): Note[] {
  return activeNotes(notes)
    .filter(isFavourite)
    .sort((a, b) => (b.favouritedAt ?? 0) - (a.favouritedAt ?? 0) || (a.title < b.title ? -1 : a.title > b.title ? 1 : 0));
}

/** The favourites list's two sections. The split is display only: a bookmark is a note in a folder, and
 *  favouriting one is the same act as favouriting any other note. */
export function favouriteGroups(notes: Note[]): { notes: Note[]; bookmarks: Note[] } {
  const favourites = favouritedNotes(notes);
  return { notes: favourites.filter((note) => !isBookmark(note)), bookmarks: favourites.filter(isBookmark) };
}

/** How many favourites there are, for a badge or an empty state. Counted over live notes, so it always
 *  agrees with the list. */
export const favouriteCount = (notes: Note[]) => favouritedNotes(notes).length;
