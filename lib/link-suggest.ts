import { headingsIn } from "./headings";
import { norm } from "./links";
import type { Note } from "./notes";

/** A row in the `[[` autocomplete: what it says, and the text that goes between the brackets. */
export type LinkSuggestion = {
  key: string;
  label: string;
  hint: string;
  /** What replaces the typed query. `]]` is added by the caller. */
  insert: string;
  /** Leave the caret before the closing brackets instead of after them. True for the alias row, whose whole
   *  point is that the visible text is typed there; every other row ends the link and the caret goes past
   *  `]]`, so typing after a link does not end up inside it. */
  caretBeforeClose?: boolean;
};

const MAX_ROWS = 6;

/** What to offer while a `[[` is being typed.
 *
 *  Three shapes, in this order:
 *  - `[[` and a title: the notes whose title matches.
 *  - `[[Note#` : the headings of that note, read through the non-prose mask, so a `#` inside a code block
 *    is not offered as a place to link to. The insert carries the heading, `[[Note#Heading]]`.
 *  - one alias row for the best match, which leaves the caret where the visible text goes, `[[Note|]]`.
 *
 *  The note being edited is not offered to itself, and a query that matches nothing offers nothing rather
 *  than the whole notebook: the list is a filter, not a picker.
 */
export function linkSuggestions(notes: readonly Note[], currentId: string, query: string): LinkSuggestion[] {
  const hash = query.indexOf("#");
  if (hash >= 0) {
    const notePart = norm(query.slice(0, hash));
    const headingPart = norm(query.slice(hash + 1));
    const target = notes.find((n) => norm(n.title) === notePart) ?? notes.find((n) => norm(n.title).includes(notePart) && notePart !== "");
    if (!target) return [];
    return headingsIn(target.content)
      .filter((h) => norm(h.text).includes(headingPart))
      .slice(0, MAX_ROWS)
      .map((h) => ({
        key: `${target.id}#${h.offset}`,
        label: h.text,
        hint: `${target.title} · level ${h.level}`,
        insert: `${target.title}#${h.text}`,
      }));
  }

  const q = norm(query);
  const matches = notes
    .filter((n) => n.id !== currentId && (q === "" || norm(n.title).includes(q)))
    .sort((a, b) => a.title.localeCompare(b.title))
    .slice(0, MAX_ROWS)
    .map((n) => ({ key: n.id, label: n.title, hint: "link", insert: n.title }));
  if (!matches.length) return [];
  // One alias row, for the first match: it is the common case (a link whose words differ from the title)
  // and a row per note would double a list that is already six long.
  const first = matches[0];
  return [
    ...matches,
    { key: `${first.key}|alias`, label: `${first.label} with different text`, hint: "[[note|shown]]", insert: `${first.insert}|`, caretBeforeClose: true },
  ];
}
