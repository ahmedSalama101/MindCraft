import { type Note } from "./notes";

/** How the notes list is ordered.
 *
 *  Title is what the list has always done, so it is where the list starts until a person picks otherwise:
 *  a sort control that reordered their notes the first time they saw it would be the app deciding
 *  something they never asked for. The choice is remembered per device, beside the other list settings,
 *  because it is a view preference and not part of the notebook.
 */
export type ListSort = "title" | "updated" | "created";

export const LIST_SORTS: { mode: ListSort; label: string }[] = [
  { mode: "title", label: "Title" },
  { mode: "updated", label: "Last edited" },
  { mode: "created", label: "Newest" },
];

const KEY = "mindcraft:list-sort";

export function readListSort(): ListSort {
  try {
    const v = localStorage.getItem(KEY);
    return LIST_SORTS.some((s) => s.mode === v) ? (v as ListSort) : "title";
  } catch {
    // A browser that refuses storage still gets a list; it is just always in the default order.
    return "title";
  }
}

export function writeListSort(mode: ListSort): void {
  try {
    localStorage.setItem(KEY, mode);
  } catch { /* nothing to remember it with */ }
}

/** The order a list draws in. Every order is total: title breaks a tie, so two notes edited in the same
 *  millisecond cannot swap places between two renders. The input is not sorted in place - the list it came
 *  from is the notebook. */
export function sortNotes<T extends Note>(notes: readonly T[], mode: ListSort): T[] {
  const byTitle = (a: T, b: T) => a.title.localeCompare(b.title);
  if (mode === "created") return [...notes].sort((a, b) => b.created - a.created || byTitle(a, b));
  if (mode === "updated") return [...notes].sort((a, b) => b.updated - a.updated || byTitle(a, b));
  return [...notes].sort(byTitle);
}
