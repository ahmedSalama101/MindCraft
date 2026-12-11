import { naturalCompare } from "./natural";
import { type Note } from "./notes";

/** How the notes list is ordered.
 *
 *  Title is what the list has always done, so it is where the list starts until a person picks otherwise:
 *  a sort control that reordered their notes the first time they saw it would be the app deciding
 *  something they never asked for. The choice is remembered per device, beside the other list settings,
 *  because it is a view preference and not part of the notebook.
 */
export type ListSort = "title" | "updated" | "created" | "tag";

export const LIST_SORTS: { mode: ListSort; label: string }[] = [
  { mode: "title", label: "Title" },
  { mode: "updated", label: "Last edited" },
  { mode: "created", label: "Newest" },
  { mode: "tag", label: "Tag" },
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

/** Components that draw the order, so a change here reaches them without a second copy of the mode in state. */
const sortListeners = new Set<() => void>();

export function subscribeListSort(listener: () => void): () => void {
  sortListeners.add(listener);
  return () => { sortListeners.delete(listener); };
}

/** What the server and the first client render say. The page is static HTML, so neither can know what this
 *  browser last chose; the stored value arrives through the subscription, not through a state set in an effect. */
export function readListSortOnServer(): ListSort {
  return "title";
}

export function writeListSort(mode: ListSort): void {
  try {
    localStorage.setItem(KEY, mode);
  } catch { /* nothing to remember it with */ }
  for (const listener of sortListeners) listener();
}

/** The order a list draws in. Every order is total: title breaks a tie, so two notes edited in the same
 *  millisecond cannot swap places between two renders. The input is not sorted in place - the list it came
 *  from is the notebook. */
export function sortNotes<T extends Note>(notes: readonly T[], mode: ListSort, tagsOf: (note: T) => readonly string[] = () => []): T[] {
  const byTitle = (a: T, b: T) => a.title.localeCompare(b.title);
  if (mode === "created") return [...notes].sort((a, b) => b.created - a.created || byTitle(a, b));
  if (mode === "updated") return [...notes].sort((a, b) => b.updated - a.updated || byTitle(a, b));
  if (mode === "tag") {
    // By the note's first tag, which is the one the note leads with. Notes with no tag go after every
    // tagged note as one block rather than being scattered through the list by title, and every group is
    // finished by title so two notes cannot swap places between renders.
    const first = new Map<T, string | null>(notes.map((n) => [n, tagsOf(n)[0] ?? null]));
    return [...notes].sort((a, b) => {
      const ta = first.get(a) ?? null;
      const tb = first.get(b) ?? null;
      if (ta === null && tb === null) return byTitle(a, b);
      if (ta === null) return 1;
      if (tb === null) return -1;
      // The same comparison the tag cloud uses: numbers inside a name as numbers, so the list and the
      // row agree about what order tags come in.
      return naturalCompare(ta, tb) || byTitle(a, b);
    });
  }
  return [...notes].sort(byTitle);
}
